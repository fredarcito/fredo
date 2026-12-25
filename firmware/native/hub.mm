#import <Foundation/Foundation.h>
#include "hub.hpp"
#include <deque>
#include <mutex>

namespace hub {
static std::mutex lock;
static std::deque<std::string> pending;
static NSURLSessionWebSocketTask *active;
static NSString *authorization;

void setKey(const std::string &key) {
    authorization = [@"Bearer " stringByAppendingString:@(key.c_str())];
}

const char *key() { return authorization.UTF8String; }

void send(const std::string &json) {
    @autoreleasepool {
        NSURLSessionWebSocketTask *socket;
        {
            std::lock_guard<std::mutex> guard(lock);
            socket = active;
        }
        if (!socket) return;
        NSString *text = [NSString stringWithUTF8String:json.c_str()];
        [socket sendMessage:[[NSURLSessionWebSocketMessage alloc] initWithString:text]
          completionHandler:^(NSError *error) {
            if (error) [socket cancel];
        }];
    }
}

static void receive(NSURLSessionWebSocketTask *socket) {
    [socket receiveMessageWithCompletionHandler:^(NSURLSessionWebSocketMessage *msg, NSError *error) {
        if (error || !msg) {
            std::lock_guard<std::mutex> guard(lock);
            if (socket != active) return;
            active = nil;
            pending.clear();
            pending.emplace_back(R"({"type":"offline"})");
            [socket cancel];
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC),
                           dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{ connect(); });
            return;
        }
        NSData *data = msg.data ?: [msg.string dataUsingEncoding:NSUTF8StringEncoding];
        if (data.length) {
            std::lock_guard<std::mutex> guard(lock);
            pending.emplace_back((const char *)data.bytes, data.length);
            if (pending.size() < 16) receive(socket);
        } else receive(socket);
    }];
}

void connect() {
    @autoreleasepool {
        const char *port = std::getenv("FREDO_PORT");
        NSString *url = [NSString stringWithFormat:@"ws://127.0.0.1:%d/ws", port ? atoi(port) : 7777];
        auto request = [NSMutableURLRequest requestWithURL:[NSURL URLWithString:url]];
        if (authorization) [request setValue:authorization forHTTPHeaderField:@"Authorization"];
        auto socket = [NSURLSession.sharedSession webSocketTaskWithRequest:request];
        socket.maximumMessageSize = 2 * 1024 * 1024;
        {
            std::lock_guard<std::mutex> guard(lock);
            active = socket;
        }
        [socket resume];
        send(R"({"type":"hello","protocol":1,"robot":{"kind":"virtual","name":"Fredo native LVGL"}})");
        receive(socket);
    }
}

std::string poll() {
    std::lock_guard<std::mutex> guard(lock);
    if (pending.empty()) return {};
    if (pending.size()==16 && active) receive(active);
    auto data = std::move(pending.front());
    pending.pop_front();
    return data;
}
}
