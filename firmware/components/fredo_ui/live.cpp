#include "live.hpp"
#include "jsons.hpp"
#include <cmath>
#include <vector>

namespace fredo {
const jsons::J jsons::none;
}
namespace fredo::live {
using namespace jsons;
namespace {
bool parse(const S &text, fredo_wire_json::Document &d) {
    d.Parse<fredo_wire_json::kParseIterativeFlag>(text.c_str());
    return !d.HasParseError();
}
S num(double v) {
    char text[32];
    std::snprintf(text, sizeof text, "%.10g", v);
    return text;
}
// A center with n0, n1…
struct Card {
    S children, nodes, props;
    int count = 0;
    void add(const char *type, const S &props) {
        const S key = "\"n" + std::to_string(count++) + "\"";
        children += (children.empty() ? "" : ",") + key;
        nodes += "," + key + ":{\"type\":\"" + type + "\",\"props\":{" + props + "},\"children\":[]}";
    }
    void text(const char *type, const S &s) { add(type, "\"text\":" + quote(s)); }
    S build() const {
        return R"({"root":"root","elements":{"root":{"type":"center","props":{)" + props + R"(},"children":[)" + children + "]}" + nodes + "}}";
    }
};
// For an address: only what a city's name may have goes as it is.
S escape(const S &s) {
    S out;
    char text[4];
    for (const unsigned char c : s) {
        if (std::isalnum(c) || std::strchr("-_.~", c)) out += char(c);
        else std::snprintf(text, sizeof text, "%%%02X", c), out += text;
    }
    return out;
}

S price(const S &pair, Get get, std::time_t now) {
    S body;
    fredo_wire_json::Document d;
    // Each hour, the newest first: [time, low, high, open, close, volume].
    if (!get("https://api.exchange.coinbase.com/products/" + escape(pair) + "/candles?granularity=3600", body) || !parse(body, d) || !d.IsArray()) return {};
    std::vector<double> points;
    for (auto &hour : d.GetArray()) {
        if (points.size() == 25) break;
        if (!hour.IsArray() || hour.Size() < 5 || !hour[4].IsNumber() || !(hour[4].GetDouble() > 0)) return {};
        points.insert(points.begin(), hour[4].GetDouble());
    }
    if (points.size() < 2) return {};
    const auto dash = pair.find('-');
    const S coin = pair.substr(0, dash), money = pair.substr(dash + 1);
    const double last = points.back();
    S line;
    for (const double p : points) line += (line.empty() ? "" : ",") + num(p);
    Card card;
    card.props = R"("align":"center")";
    card.text("label", (coin == "BTC" ? S("Bitcoin") : coin) + " · 24 horas");
    // "49.413", or "0,1234".
    char price[40];
    std::snprintf(price, sizeof price, "%.*f", last >= 1000 ? 0 : last >= 1 ? 2 : 4, last);
    S shown = price;
    const auto dot = shown.find('.');
    if (dot != S::npos) shown[dot] = ',';
    for (int i = int(dot == S::npos ? shown.size() : dot) - 3; i > 0; i -= 3) shown.insert(size_t(i), ".");
    card.add("title", "\"size\":\"lg\",\"text\":" + quote(money == "USD" ? "$" + shown : shown + " " + money));
    card.add("delta", "\"value\":" + num((last / points.front() - 1) * 100));
    card.add("sparkline", "\"points\":[" + line + "],\"fill\":true");
    char at[8] = "";
    std::tm local{};
    if (now > 1700000000 && localtime_r(&now, &local)) std::strftime(at, sizeof at, "%H:%M", &local);
    card.text("label", *at ? at : "Coinbase"); // showAge() writes here
    return card.build();
}

struct Place { S name; double latitude = 0, longitude = 0; };
// Some services give the coordinates as text.
bool coordinate(const J &v, const char *key, double &to) {
    auto &at = field(v, key);
    if (at.IsNumber()) return to = at.GetDouble(), true;
    if (!at.IsString()) return false;
    char *end;
    to = std::strtod(at.GetString(), &end);
    return end != at.GetString() && !*end;
}
bool placeFrom(const J &v, const char *name, Place &to) {
    to.name = str(v, name);
    return !to.name.empty() && coordinate(v, "latitude", to.latitude) && coordinate(v, "longitude", to.longitude);
}
// Where it is, from the address that the internet sees: it may have moved since the last time.
bool here(Get get, Place &to) {
    for (const char *url : {"https://ipwho.is/", "https://get.geojs.io/v1/ip/geo.json"}) {
        S body;
        fredo_wire_json::Document d;
        if (get(url, body) && parse(body, d) && !field(d, "success").IsFalse() && placeFrom(d, "city", to)) return true;
    }
    return false;
}

S weather(const J &source, Get get) {
    S body;
    Place place;
    if (const S city = str(source, "city"); city.empty()) {
        if (!here(get, place)) return {};
    } else {
        const S country = str(source, "country");
        fredo_wire_json::Document d;
        if (!get("https://geocoding-api.open-meteo.com/v1/search?name=" + escape(city) + "&count=1&language=es" +
                     (country.empty() ? "" : "&countryCode=" + escape(country)), body) || !parse(body, d)) return {};
        auto &found = field(d, "results");
        if (!found.IsArray() || found.Empty() || !placeFrom(found[0], "name", place)) {
            Card card;
            card.text("title", "Clima");
            card.text("text", "No encontré esa ciudad.");
            return card.build();
        }
        body.clear();
    }
    fredo_wire_json::Document d;
    if (!get("https://api.open-meteo.com/v1/forecast?latitude=" + num(place.latitude) + "&longitude=" + num(place.longitude) +
                 "&timezone=auto&current=temperature_2m,relative_humidity_2m,weather_code,is_day"
                 "&daily=temperature_2m_max,temperature_2m_min&forecast_days=1", body) || !parse(body, d)) return {};
    auto &current = field(d, "current");
    if (!field(current, "temperature_2m").IsNumber() || !field(current, "relative_humidity_2m").IsNumber() ||
        !field(current, "weather_code").IsNumber()) return {};
    const int code = int(number(current, "weather_code"));
    const int index = code <= 3 ? std::max(code, 0) : code < 50 ? 4 : code >= 95 ? 5 : (code >= 71 && code <= 77) || code >= 85 ? 6 : 7;
    static constexpr const char *skies[] = {"Despejado", "Casi despejado", "Algo nublado", "Nublado", "Niebla", "Tormenta", "Nieve", "Lluvia"};
    const char *scene = code <= 1 ? (number(current, "is_day", 1) == 0 ? "moon" : "sun") : index == 5 || index == 7 ? "rain" : "cloud";
    auto day = [&](const char *key, double &to) {
        auto &all = field(field(d, "daily"), key);
        if (!all.IsArray() || all.Empty() || !all[0].IsNumber()) return false;
        to = all[0].GetDouble();
        return true;
    };
    double high = 0, low = 0;
    const S humidity = num(number(current, "relative_humidity_2m")) + " %";
    const bool range = day("temperature_2m_max", high) && day("temperature_2m_min", low);
    const S time = str(current, "time");
    Card card;
    card.text("title", place.name);
    card.add("number", "\"value\":" + num(number(current, "temperature_2m")) + R"(,"unit":"°C","sky":")" + scene + "\"" +
                          (range ? ",\"range\":\"" + num(std::round(low) + 0.) + "° a " + num(std::round(high) + 0.) + "°\"" : S()));
    card.add("tag", "\"text\":" + quote(skies[index]) + R"(,"tone":"info")");
    card.text("text", range ? "Máx. " + num(std::round(high)) + "° · Mín. " + num(std::round(low)) + "° · " + humidity : "Humedad " + humidity);
    card.text("text", time.size() >= 16 ? "Open-Meteo · " + time.substr(11, 5) : S("Open-Meteo"));
    return card.build();
}
}

bool alone(const S &source) {
    fredo_wire_json::Document d;
    return parse(source, d) && (field(d, "weather").IsObject() || field(d, "price").IsObject());
}
S build(const S &source, Get get, std::time_t now) {
    fredo_wire_json::Document d;
    if (!parse(source, d)) return {};
    if (field(d, "price").IsObject()) return price(str(field(d, "price"), "pair"), get, now);
    if (field(d, "weather").IsObject()) return weather(field(d, "weather"), get);
    return {};
}
S ago(long long seconds) {
    if (seconds < 3600) return "hace " + std::to_string(std::max(1LL, seconds / 60)) + " min";
    if (seconds < 86400) return "hace " + std::to_string(seconds / 3600) + " h";
    const auto days = seconds / 86400;
    return "hace " + std::to_string(days) + (days == 1 ? " día" : " días");
}
} // namespace fredo::live
