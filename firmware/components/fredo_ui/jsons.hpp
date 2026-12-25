#pragma once
// JSON as it travels: shared by what reads messages and what builds views.
#include <string>
#include <algorithm>
#include <cstdlib>
#define RAPIDJSON_NAMESPACE fredo_wire_json
#define RAPIDJSON_MALLOC(size) std::malloc(size)
#define RAPIDJSON_REALLOC(ptr, size) std::realloc(ptr, size)
#define RAPIDJSON_FREE(ptr) std::free(ptr)
#include <src/libs/thorvg/rapidjson/document.h>
#include <src/libs/thorvg/rapidjson/writer.h>
#include <src/libs/thorvg/rapidjson/stringbuffer.h>

namespace fredo::jsons {
using S = std::string;
using J = fredo_wire_json::Value;
extern const J none; // live.cpp
inline const J &field(const J &v, const char *key) {
    if (!v.IsObject()) return none;
    auto it = v.FindMember(key);
    return it == v.MemberEnd() ? none : it->value;
}
inline S str(const J &v, const char *key, S fallback = {}) {
    auto &val = field(v, key);
    return val.IsString() ? val.GetString() : fallback;
}
inline double number(const J &v, const char *key, double fallback = 0) {
    auto &val = field(v, key);
    return val.IsNumber() ? val.GetDouble() : fallback;
}
inline S json(const J &v) {
    fredo_wire_json::StringBuffer b;
    fredo_wire_json::Writer<fredo_wire_json::StringBuffer> writer(b);
    v.Accept(writer);
    return b.GetString();
}
inline S quote(const S &s) { return json(J(fredo_wire_json::StringRef(s.c_str()))); }
}
