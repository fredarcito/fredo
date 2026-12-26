#include "robot.hpp"
#include "raster.hpp"
// Hub snapshots can contain every app. Keep their transient parser storage
// separate from LVGL's fixed display heap and use small chunks for short events.
#include "live.hpp"
#include "jsons.hpp"
#include <algorithm>
#include <cstdlib>
#include <cstring>
#include <cstdio>

namespace fredo {
namespace {
using jsons::S;
using jsons::J;
using jsons::none;
using jsons::field;
using jsons::str;
using jsons::number;
using jsons::json;
using jsons::quote;
using Action = Ui::Action;
using Screen = Ui::Screen;
template <class V, class F> size_t eraseIf(V &all, F gone) {
    const auto end = std::remove_if(all.begin(),all.end(),gone);
    const size_t n = size_t(all.end()-end);
    all.erase(end,all.end());
    return n;
}
template <class R> R reminderFrom(const J &v) {
    R r;
    r.id = str(v,"id"), r.source = str(v,"source"), r.title = str(v,"title");
    r.due = int64_t(number(v,"due"));
    if (auto &options = field(v,"options"); options.IsArray())
        for (auto &o : options.GetArray()) if (o.IsString()) r.options.push_back(o.GetString());
    return r;
}
S emotion(const J &cmd) {
    if (field(cmd,"mood").IsString()) return str(cmd,"mood");
    auto &nodes = field(field(cmd,"view"),"elements");
    if (nodes.IsObject()) for (auto &n : nodes.GetObject()) {
        if (str(n.value,"type") == "delta") {
            double change = number(field(n.value,"props"),"value");
            if (change) return change > 0 ? "happy" : "worried";
        }
    }
    return "neutral";
}
S first(const S &s, size_t n) {
    size_t p = 0;
    while (p < s.size() && n--) {
        ++p;
        while (p < s.size() && (s[p] & 0xc0) == 0x80) ++p;
    }
    return s.substr(0,p);
}
// What a phone's camera reads to join a network. Its own marks go escaped.
S wifiCode(const S &name, const S &key) {
    auto escaped = [](const S &text) {
        S out;
        for (char c : text) {
            if (std::strchr("\\;,:\"", c)) out += '\\';
            out += c;
        }
        return out;
    };
    return "WIFI:T:" + S(key.empty() ? "nopass" : "WPA") + ";S:" + escaped(name) + ";P:" + escaped(key) + ";;";
}
// Compose local screens from the same primitives as fredo_view.
struct Page {
    S children, nodes, gap = "sm", align = "start";
    void add(const S &key, const S &type, const S &props) {
        if (!children.empty()) children += ",";
        children += quote(key);
        nodes += "," + quote(key) + ":{\"type\":" + quote(type) + ",\"props\":{" + props + "}}";
    }
    void text(const S &key, const S &type, const S &s) {
        if (!s.empty()) add(key,type,"\"text\":" + quote(s));
    }
    // A column of elements that counts as one child of the page (a stack holds six). A list
    // of rows shows three and scrolls to the rest.
    void group(const S &key, const Page &inner, bool list = false) {
        if (inner.children.empty()) return;
        if (!children.empty()) children += ",";
        children += quote(key);
        nodes += "," + quote(key) + (list ? R"(:{"type":"list","props":{"scrollable":true},"children":[)" :
                 R"(:{"type":"stack","props":{"gap":"sm","align":)" + quote(inner.align) + R"(},"children":[)") + inner.children + "]}" + inner.nodes;
    }
    S build() const {
        return R"({"root":"root","elements":{"root":{"type":"center","props":{"gap":)" + quote(gap) + R"(,"align":)" + quote(align) + R"(},"children":[)" +
            children + "]}" + nodes + "}}";
    }
};
}

// "2 h 40 min": a bit less than what there is, never more.
static S spell(int seconds) {
    const int minutes = std::max(0,seconds/60);
    if (minutes < 60) return std::to_string(minutes) + " min";
    const int rest = minutes%60/10*10;
    return std::to_string(minutes/60) + " h" + (rest ? " " + std::to_string(rest) + " min" : "");
}

// One local view for the active tool. Rebuild it only on navigation or edits.
void Ui::refreshLocal() {
    refresh_ = false;
    Page p;
    if (builtin() == Calendar) {
        const int current = (date_.tm_year+1900)*12 + date_.tm_mon;
        const int shown = current + month_;
        p.add("date","calendar","\"month\":" + std::to_string(shown%12+1) +
              ",\"year\":" + std::to_string(shown/12) +
              ",\"day\":" + std::to_string(month_ ? 1 : date_.tm_mday));
        p.add("month","buttons",R"("items":[{"icon":"skip-back"},{"icon":"calendar"},{"icon":"skip-forward"}])");
    } else if (builtin() == Timer || builtin() == Pomodoro) {
        const bool focus = builtin()==Pomodoro;
        const auto &timer = focus ? pomodoro_ : timer_;
        if (focus) {
            p.text("title","title",phase_%2 ? (phase_==7 ? "Pausa larga" : "Pausa") : "Pomodoro");
            p.text("block","label","Bloque " + std::to_string(phase_/2+1) + " de 4");
        } else p.text("title","title",timer.remaining ? "Temporizador" : "¡Tiempo!");
        p.add("timer","timer","\"seconds\":" + std::to_string(timer.duration/1000) +
              ",\"remaining\":" + std::to_string(timer.remaining / 1000.) +
              ",\"running\":" + (timer.running ? "true" : "false"));
        if (!focus && !timer.running)
            p.add("adjust","buttons",R"("items":[{"label":"-1 min"},{"label":"+1 min"}])");
        if (focus) p.add("cycle","buttons",R"("items":[{"label":"Reiniciar"},{"label":"Saltar"}])");
        else p.add("reset","label",R"("text":"Reiniciar","press":true)");
    } else if (builtin() == Settings && device) {
        const S volumeText = std::to_string(volume), brightnessText = std::to_string(brightness);
        auto toggle = [&](const S &key, const S &label, bool on) {
            p.add(key,"toggle","\"label\":" + quote(label) + ",\"value\":" + (on ? "true" : "false"));
        };
        auto percent = [&](const S &key, const S &label, int min, int value) {
            p.add(key,"slider","\"label\":" + quote(label + " · %") + ",\"min\":" + std::to_string(min) +
                  R"(,"max":100,"step":10,"value":)" + std::to_string(value));
        };
        Page rows;
        auto row = [&](const S &key, const S &icon, const S &title, const S &now) {
            rows.add(key,"row",R"("press":true,"icon":)" + quote(icon) + ",\"title\":" + quote(title) +
                     ",\"subtitle\":" + quote(now));
        };
        const S wifiNow = wifi_ == Wifi::Off ? "Sin conectar" : wifi_ == Wifi::Connected ? wifiName_ :
            wifi_ == Wifi::Setup ? "Configurando" : "Conectando…";
        auto time = [](int seconds) {
            return !seconds ? S("Nunca") : seconds < 60 ? "A los " + std::to_string(seconds) + " s" :
                seconds == 60 ? S("Al minuto") : "A los " + std::to_string(seconds/60) + " min";
        };
        if (section_ == Section::Main) { // what changes most comes first
            p.text("title","title","Configuración");
            row("character","droplet","Personaje",eyesOnly ? "Solo ojos" : "Color y forma");
            row("screen","sun","Pantalla","Brillo " + brightnessText + " %");
            row("audio","volume-2","Sonido",soundOn ? "Volumen " + volumeText + " %" : "En silencio");
            if (!assistants_.empty()) {
                auto it = std::find_if(assistants_.begin(),assistants_.end(),[&](auto &a) { return a.id == assistant_; });
                row("assistants","message-circle","Quién contesta",it == assistants_.end() ? "Elegí a alguien" :
                    it->model.empty() ? it->name : it->name + " · " + it->model);
            }
            row("network","wifi","Conexión",wifiNow);
            if (battery_.level >= 0)
                rows.add("battery","row",R"("icon":"zap","title":"Batería","subtitle":)" +
                         quote(std::to_string(battery_.level) + " %" + (battery_.charging ? " · Cargando" : "")));
            p.group("sections",rows,true);
        } else if (section_ == Section::Network) {
            p.text("title","title","Conexión");
            row("wifi","wifi","Wi-Fi",wifiNow);
            row("computer","monitor","Computadora",hub_ == Hub::Connected ? hubText_ :
                hub_ == Hub::Connecting ? "Buscando…" : "Sin emparejar");
            p.group("sections",rows);
        } else if (section_ == Section::Assistants) {
            p.text("title","title","Quién contesta");
            for (size_t i = 0; i < assistants_.size(); ++i)
                rows.add("assistant" + std::to_string(i),"row",R"("press":true,"icon":)" +
                         quote(assistants_[i].id == assistant_ ? "circle-check" : "circle") + ",\"title\":" + quote(assistants_[i].name) +
                         (assistants_[i].model.empty() ? "" : ",\"subtitle\":" + quote(assistants_[i].model)));
            p.group("list",rows,true);
        } else if (section_ == Section::Computer) {
            p.text("title","title","Computadora");
            if (wifi_ != Wifi::Connected) {
                p.text("state","text","Primero conectame al Wi-Fi.");
            } else if (hub_ == Hub::Pairing) {
                p.text("hint","text","Escribí en tu terminal:");
                p.text("command","label","fredo pair");
                p.text("code","title",hubText_);
            } else {
                p.text("state","text",hub_ == Hub::Unpaired ? S("Emparejame para recibir avisos y permisos.") :
                       (hub_ == Hub::Connected ? "Conectado a\n" : "Buscando a\n") + hubText_);
                p.add("pair","buttons",S(R"("items":[{"tone":"good","label":)") +
                      (hub_ == Hub::Unpaired ? "\"Emparejar\"" : "\"Cambiar\"") + "}]");
            }
        } else if (section_ == Section::Character) {
            p.text("title","title","Personaje");
            row("palette","droplet","Color","Tocá para elegirlo");
            p.group("sections",rows);
            toggle("eyes","Solo ojos",eyesOnly);
            percent("opacity","Opacidad",20,restOpacity);
        } else if (section_ == Section::Color) {
            p.text("title","title","Color");
            p.add("color","character","\"value\":" + std::to_string(color));
        } else if (section_ == Section::Screen) {
            p.text("title","title","Pantalla");
            percent("brightness","Brillo",10,brightness);
            row("napBattery","moon","Apagar con batería",time(napOnBattery));
            row("napCable","monitor","Apagar con cable",time(napOnCable));
            p.group("sections",rows);
        } else if (section_ == Section::Sound) {
            p.text("title","title","Sonido");
            toggle("sound","Activado",soundOn);
            percent("volume","Volumen",10,volume);
        } else if (wifi_ == Wifi::Setup) {
            p.align = "center";
            p.text("title","label","Escaneá para conectarme");
            p.add("code","qrCode","\"text\":" + quote(wifiCode(wifiName_,wifiKey_)));
            p.text("name","label",wifiName_ + " · " + wifiKey_);
            p.text("address","label","192.168.4.1");
        } else {
            p.text("title","title","Wi-Fi");
            p.text("state","text",wifi_ == Wifi::Off ? S("Conectame para ponerme en hora.") :
                   (wifi_ == Wifi::Connected ? "Conectado a\n" : "Conectando…\n") + wifiName_);
            p.add("setup","buttons",S(R"("items":[{"tone":"good","label":)") +
                  (wifi_ == Wifi::Off ? "\"Conectar\"" : "\"Cambiar red\"") + "}]");
        }
    } else if (builtin() == Labyrinth) {
        const int level = maze.saved.level, best = maze.saved.best[level-1];
        const bool won = maze.moment() == MazeGame::Moment::Won;
        auto shown = [](int tenths) { return std::max(1,(tenths+5)/10); };
        auto time = [&](int tenths) {
            const int s = shown(tenths);
            return s < 60 ? std::to_string(s) + " s" : std::to_string(s/60) + (s%60 < 10 ? ":0" : ":") + std::to_string(s%60);
        };
        p.align = "center";
        p.gap = "lg";
        Page words;
        words.align = "center";
        words.text("title","title",won ? "¡Llegaste!" : "Laberinto");
        if (won) {
            const int s = shown(maze.tenths());
            words.add("time","number",R"("size":"md","value":)" + std::to_string(s%60) +
                      (s < 60 ? R"(,"unit":" s")" : ",\"prefix\":" + quote(std::to_string(s/60) + (s%60 < 10 ? ":0" : ":"))));
        } else if (maze.reached() > 1) {
            words.add("level","counter",R"("min":1,"max":)" + std::to_string(maze.reached()) + ",\"value\":" + std::to_string(level));
        } else words.add("level","number",R"("size":"md","prefix":"Nivel ","value":)" + std::to_string(level));
        if (won && maze.record()) words.add("hint","label",R"("text":"Es tu mejor tiempo","tone":"good")");
        else if (!won && maze.reached() > 1) words.text("hint","label",best ? "Nivel · mejor: " + time(best) : S("Nivel sin terminar"));
        else words.text("hint","label",best ? "Tu mejor tiempo: " + time(best) : "Inclinalo para mover la bolita");
        p.group("words",words);
        p.add("maze","buttons",won ? R"("items":[{"label":"Salir","tone":"neutral"},{"tone":"good","label":"Nivel )" +
              std::to_string(std::min(level+1,MazeGame::lastLevel)) + "\"}]" : S(R"("items":[{"label":"Jugar","tone":"good"}])"));
    } else if (builtin() == HotPotato) {
        const bool over = potato.moment() == Potato::Moment::Over;
        p.align = "center";
        p.gap = "lg";
        Page words;
        words.align = "center";
        words.text("title","title",over ? "¡Bum!" : "Papa caliente");
        words.add("what","title",over ? R"("size":"lg","text":"Te tocó")" : R"("size":"lg","text":"Pásenselo")");
        words.text("hint","label",over ? "Aguantó " + std::to_string(potato.seconds()) + " segundos" : S("Que no te explote en la mano"));
        p.group("words",words);
        p.add("potato","buttons",over ? R"("items":[{"label":"Salir","tone":"neutral"},{"tone":"good","label":"Otra ronda"}])" :
              R"("items":[{"label":"Jugar","tone":"good"}])");
    } else if (builtin() == Spaceship) { // over a game
        p.align = "center";
        p.gap = "lg";
        p.text("title","title","En pausa");
        p.add("score","number",R"("size":"lg","value":)" + std::to_string(orbit.score()));
        p.add("orbit","buttons",R"("items":[{"label":"Salir","tone":"neutral"},{"label":"Seguir","tone":"info","solid":true}])");
    } else if (builtin() == Meeting && recorder_.on) {
        p.align = "center";
        if (recorder_.room >= lowRoom) p.add("rec","tag",R"("dot":true,"text":"Grabando")");
        else p.add("rec","tag","\"tone\":\"bad\",\"text\":" + quote("Queda lugar para " + spell(recorder_.room)));
        p.add("clock","title","\"size\":\"xl\",\"text\":" + quote(recordedTime()));
        p.add("record","buttons",R"("items":[{"label":"Terminar","tone":"info","solid":true}])");
    } else if (builtin() == Meeting) {
        using End = Recorder::End;
        const bool fits = recorder_.room >= leastRoom;
        const auto end = recordEnd_;
        const S percent = std::to_string(recorder_.sent) + " %";
        auto big = [&](const S &text) { p.add("big","title","\"size\":\"lg\",\"text\":" + quote(text)); };
        p.align = "center";
        if (end == End::Saved) {
            const bool there = !recorder_.waiting, going = !there && recorder_.sent >= 0;
            p.text("title","label",there ? "Ya está en la Mac" : going ? "Pasando a la Mac" : "Guardada");
            big(recorded_ < 60 ? std::to_string(std::max(0,recorded_)) + " s" : spell(recorded_));
            if (going) p.add("sent","tag","\"tone\":\"info\",\"text\":" + quote(percent));
            else p.text("next","label",there ? "Te aviso al tener el texto" : "La paso al ver la Mac");
        } else if (end == End::None && fits) {
            p.add("icon","icon",R"("name":"mic","tone":"info")");
            big(spell(recorder_.room));
            p.text("room","label","de lugar");
        } else {
            p.text("title","title",end==End::None ? "Grabar" : end==End::Failed ? "Se cortó" : "Guardada");
            p.add("room","text","\"lines\":2,\"text\":" + quote(
                recorder_.room < 0 ? S("No puedo guardar grabaciones.") :
                end==End::Full ? S("Terminó porque se llenó la memoria.") :
                end==End::Battery ? S("Terminó porque queda poca batería.") :
                end==End::Failed ? S("Guardé lo que alcancé a grabar.") : S("No queda lugar.")));
        }
        // The others that wait, or this one when the screen is about something else.
        if (end != End::Saved && recorder_.waiting) {
            const S many = recorder_.waiting==1 ? S("1 grabación") : std::to_string(recorder_.waiting) + " grabaciones";
            p.text("waiting","label",many + (recorder_.sent >= 0 ? " en camino a la Mac" : " sin pasar"));
        }
        if (fits) p.add("record","buttons",end==End::Saved ? R"("items":[{"label":"Grabar otra","tone":"neutral"}])" :
                        R"("items":[{"label":"Grabar","tone":"info","solid":true}])");
    } else if (builtin() == Guests && wifi_ == Wifi::Connected) {
        p.align = "center";
        p.text("title","label","Escaneá para conectarte");
        p.add("code","qrCode","\"text\":" + quote(wifiCode(wifiName_,wifiKey_)));
        p.text("name","label",wifiName_);
    } else if (builtin() == Guests) {
        p.text("title","title","Wi-Fi");
        p.text("state","text",wifi_ == Wifi::Off ? S("Primero conectame al Wi-Fi.") : "Conectando…\n" + wifiName_);
        if (wifi_ == Wifi::Off) p.add("setup","buttons",R"("items":[{"tone":"good","label":"Conectar"}])");
    } else if (builtin() == Settings) {
#ifdef FREDO_FLOATING
        p.add("size","slider",R"("label":"Tamaño · pt","min":60,"max":135,"step":15,"value":)" + std::to_string(restSize*3/4));
#else
        p.text("title","title","Configuración");
#endif
        p.add("opacity","slider",R"("label":"Opacidad · %","min":20,"max":100,"step":10,"value":)" + std::to_string(restOpacity));
        p.add("eyes","toggle",S(R"("label":"Solo ojos","value":)") + (eyesOnly ? "true" : "false"));
#ifdef FREDO_FLOATING
        p.add("settings","buttons",agentSetup ? R"("items":[{"label":"Agentes"},{"label":"Quién contesta"}])" : R"("items":[{"label":"Quién contesta"}])");
#endif
    }
    const float at = local_.listAt();
    if (listed_ == Section::Main) mainAt_ = at;
    local_.load(p.build().c_str(),now_);
    local_.listAt(section_ == listed_ ? at : section_ == Section::Main ? mainAt_ : 0);
    listed_ = section_;
    settled_ = false;
    dirty_ = true;
}

void Ui::localChange(const char *key, int index, double value) {
    const S name = key;
    if (name=="month") {
        const int current = (date_.tm_year+1900)*12 + date_.tm_mon;
        month_ = index==1 ? 0 : std::clamp(month_+index-1,1900*12-current,9999*12+11-current);
    } else if (name=="timer") {
        auto &timer = builtin()==Timer ? timer_ : pomodoro_;
        timer.running = !timer.running;
        timer.remaining = uint32_t(std::round(value*1000));
        timer.deadline = now_ + timer.remaining;
    } else if (name=="adjust" || name=="reset") {
        if (name=="adjust")
            timer_.duration = std::clamp(int(timer_.duration) + (index ? 60000 : -60000),60000,99*60000);
        timer_ = Countdown{timer_.duration};
    } else if (name=="cycle") {
        nextPhase(index==0);
    } else if (name=="level") {
        maze.saved.level = uint16_t(std::clamp(int(value),1,maze.reached()));
        if (onSetting) onSetting("maze",0,0,settingContext);
    } else if (name=="maze") {
        const bool won = maze.moment() == MazeGame::Moment::Won;
        if (won && !index) {
            showMaze();
            return;
        }
        if (won && maze.saved.level < MazeGame::lastLevel) {
            ++maze.saved.level;
            if (onSetting) onSetting("maze",0,0,settingContext);
        }
        maze.play(now_,random());
        view_ = nullptr; // the game paints itself
        return;
    } else if (name=="potato") {
        if (potato.moment() == Potato::Moment::Over && !index) {
            showPotato();
            return;
        }
        potato.play(now_,random());
        view_ = nullptr; // he plays it with his own face
        screen_ = Screen::Face;
        aimX_ = aimY_ = 0;
        attending_ = looking_ = false;
        express("playful");
        return;
    } else if (name=="record") {
        if (onRecord) onRecord(!recorder_.on);
        return;
    } else if (name=="orbit") {
        if (index) orbit.resume(now_);
        else orbit.home();
        view_ = nullptr;
        paged_ = now_;
        return;
    } else if (name=="setup") {
        // Its code shows in Settings.
        selected_ = menuCount()-appCount()+Settings;
        section_ = Section::Wifi;
        if (onWifi) onWifi(true);
    } else {
        if (builtin()!=Settings) return;
        if (section_==Section::Assistants) {
            const size_t i = std::strtoul(name.c_str() + std::strlen("assistant"),nullptr,10);
            if (robot_ && i < assistants_.size()) {
                robot_->send(R"({"type":"assistant","id":)" + quote(assistants_[i].id) + "}");
                assistant_ = assistants_[i].id; // the hub confirms it
            }
            refresh_ = true;
            return;
        }
        if (name=="napBattery" || name=="napCable") {
            // Each tap is the next time in the list.
            static constexpr int battery[] = {15,30,60,120,300}, cable[] = {60,300,900,1800,0};
            const bool plugged = name=="napCable";
            const int *times = plugged ? cable : battery;
            int &nap = plugged ? napOnCable : napOnBattery;
            nap = times[(std::find(times,times+5,nap)-times+1)%5];
            if (onSetting) onSetting(key,0,nap,settingContext);
            refresh_ = true;
            return;
        }
        if (name=="palette" || name=="character" || name=="screen" || name=="audio" || name=="network" ||
            name=="wifi" || name=="computer" || name=="assistants") {
            section_ = name=="palette" ? Section::Color : name=="character" ? Section::Character : name=="screen" ? Section::Screen :
                name=="audio" ? Section::Sound : name=="network" ? Section::Network :
                name=="wifi" ? Section::Wifi : name=="computer" ? Section::Computer : Section::Assistants;
            refresh_ = true;
            return;
        }
        if (name=="pair") {
            if (onHub) onHub(true);
            return;
        }
        if (name=="color") color = int(value);
        if (name=="brightness") brightness = int(value);
        if (name=="opacity") restOpacity = int(value);
        if (name=="eyes") eyesOnly = value!=0;
        if (name=="sound") soundOn = value!=0;
        if (name=="volume") volume = int(value);
        if (onSetting) onSetting(key,index,value,settingContext);
        return;
    }
    // Finish dispatching the touch before replacing its layout.
    refresh_ = true;
}

void Ui::setWifi(Wifi state, const char *name, const char *key) {
    wifi_ = state;
    wifiName_ = name;
    wifiKey_ = key;
    if (state == Wifi::Setup) setup_ = true;
    if (state == Wifi::Connected && setup_) {
        setup_ = false;
        express("happy");
        sound(Sound::Happy);
    }
    if (view_==&local_ && (builtin()==Settings || builtin()==Guests)) refresh_ = true;
    requick_ = true;
}
void Ui::setHub(Hub state, const char *text) {
    if (state == Hub::Connected && hub_ == Hub::Pairing) {
        express("happy");
        sound(Sound::Happy);
    }
    hub_ = state;
    hubText_ = text;
    if (view_==&local_ && builtin()==Settings) refresh_ = true;
}
void Ui::setAssistants(std::vector<Assistant> all, const S &selected) {
    assistants_ = std::move(all);
    assistant_ = selected;
    if (section_ == Section::Assistants && assistants_.empty()) section_ = Section::Main;
    if (view_==&local_ && builtin()==Settings) refresh_ = true;
}
void Ui::setBattery(Battery now) {
    if (now == battery_) return;
    const Battery before = battery_;
    battery_ = now;
    if (now.level < 0 || now.plugged) {
        warned_ = 0;
        low_ = false;
        if (showing(Over::Low)) closePower();
    } else {
        plugged_ = false;
        const int warning = now.level <= 5 ? 2 : now.level <= 15 ? 1 : 0;
        if (warning > warned_) {
            warned_ = warning;
            low_ = true;
        }
    }
    if (now.level >= 0 && before.level >= 0 && now.plugged && !before.plugged) {
        use();
        plugged_ = true;
    }
    if (view_==&local_ && builtin()==Settings) refresh_ = true;
    requick_ = true;
}
void Ui::showQuick() {
    loadQuick();
    over_ = Over::Quick;
    powerUntil_ = 0;
    showOver();
}
void Ui::loadQuick() {
    requick_ = false;
    Page p;
    p.align = "center";
    p.gap = "lg";
    p.add("status","label","\"battery\":" + std::to_string(battery_.level) + R"(,"low":)" +
          (battery_.level <= 15 && !battery_.plugged ? "true" : "false") + ",\"text\":" +
          quote(wifi_ == Wifi::Connected ? wifiName_ : "Sin Wi-Fi"));
    p.add("quick","buttons",S(R"("round":true,"items":[{"label":"Sonido","icon":)") + (soundOn ? R"("volume-2","solid":true)" : R"("volume-x")") +
          R"(},{"label":"Dormir","icon":"moon"},{"label":"Ajustes","icon":"settings"}])");
    p.add("brightness","slider",R"("icon":"sun","min":10,"max":100,"step":10,"value":)" + std::to_string(brightness));
    p.add("volume","slider",R"("icon":"volume-2","min":0,"max":100,"step":10,"value":)" + std::to_string(soundOn ? volume : 0));
    power_.context = this;
    power_.onChange = [](const char *key,int index,double value,void *ui) {
        auto &self = *static_cast<Ui *>(ui);
        auto tell = [&](const char *setting, double now) { if (self.onSetting) self.onSetting(setting,0,now,self.settingContext); };
        if (S(key)=="brightness") {
            self.brightness = int(value);
            tell(key,value);
        } else if (S(key)=="volume") {
            // All the way down is silence, and keeps the volume for when it comes back.
            const bool on = value > 0;
            if (on) self.volume = int(value);
            if (on != self.soundOn) self.requick_ = true;
            self.soundOn = on;
            tell(key,value);
        } else if (index==0) {
            self.soundOn = !self.soundOn;
            tell("sound",self.soundOn);
            self.requick_ = true; // once the touch is over
        } else if (index==1) {
            self.powerUntil_ = self.now_ | 1;
            self.napNow_ = true;
        } else {
            self.open(self.menuCount()-self.appCount()+Settings);
        }
    };
    power_.load(p.build().c_str(),now_);
}
void Ui::showPower(bool low) {
    Page p;
    p.align = "center";
    p.gap = "lg";
    const S level = std::to_string(battery_.level);
    p.add("level","progressRing",S(R"("battery":true,"tone":)") + (low ? R"("bad")" : R"("good","big":true)") +
          ",\"value\":" + level);
    if (low) {
        Page words;
        words.align = "center";
        words.text("title","title","Me queda " + level + " %");
        words.text("hint","label","Enchufame cuando puedas.");
        p.group("words",words);
        p.add("read","buttons",R"("items":[{"label":"Leído"}])");
    } else p.text("state","label",battery_.charging ? "Cargando" : "Enchufado");
    power_.context = this;
    power_.onChange = [](const char *,int,double,void *ui) {
        auto &self = *static_cast<Ui *>(ui);
        self.powerUntil_ = self.now_ | 1; // once the touch is over
    };
    power_.load(p.build().c_str(),now_);
    over_ = low ? Over::Low : Over::Charging;
    powerUntil_ = low ? 0 : (now_ + 3000) | 1;
    showOver();
}
void Ui::showOver() {
    powerFrom_ = screen_;
    view_ = &power_;
    screen_ = Screen::App;
    direction_ = 0;
    paged_ = now_;
    settled_ = false;
    dirty_ = true;
    if (mood_) play(0);
}
void Ui::closePower() {
    view_ = nullptr;
    screen_ = powerFrom_;
    paged_ = now_;
    down_ = false;
    aimX_ = aimY_ = 0;
    settled_ = false;
    dirty_ = true;
}
void Ui::wake() {
    use();
    if (showing(Over::Quick)) closePower();
    idle_ = now_;
    if (sleeping_) play(0);
    if (recorder_.on && !(robot_ && robot_->reading())) showRecorder();
#ifndef FREDO_FLOATING
    painted_ = {0,0,size,size};
#endif
    settled_ = false;
    dirty_ = true;
}

void Ui::openWifi() {
    open(menuCount()-appCount()+Settings);
    section_ = Section::Wifi;
    refreshLocal();
}

void Ui::setRecorder(const Recorder &now) {
    if (now == recorder_) return;
    const auto before = std::exchange(recorder_,now);
    if (now.on && !before.on) recordingSince_ = now_, recorded_ = 0, pulse_.start();
    if (before.on && !now.on) recorded_ = int((now_-recordingSince_)/1000), pulse_.finish();
    if (now.on != before.on || (now.on && now.room < lowRoom && before.room >= lowRoom)) use();
    // While it goes on, only the minutes that are left change what it says.
    bool same = now.on && before.on && (now.room >= lowRoom || now.room/60 == before.room/60);
    if (!now.on && !before.on && now.sent >= 0 && before.sent >= 0 && now.waiting == before.waiting) {
        same = true;
        if (view_==&local_ && builtin()==Meeting && !refresh_) local_.setText("sent",(std::to_string(now.sent) + " %").c_str());
    }
    if (before.on && !now.on) {
        // He says why it ended by himself, whatever was on the screen. Not over a question.
        if (now.end != Recorder::End::Saved && !hot() && !(robot_ && robot_->reading())) showRecorder();
        recordEnd_ = now.end;
    }
    if (!same && view_==&local_ && builtin()==Meeting) refresh_ = true;
    settled_ = false;
    dirty_ = true;
}
void Ui::showRecorder() {
    use();
    if (view_==&local_ && builtin()==Meeting) return;
    open(menuCount()-appCount()+Meeting);
}
void Ui::hear(float level) {
    if (!recorder_.on) return;
    pulse_.hear(level,int((now_-recordingSince_)/1000));
    if (!(view_==&local_ && builtin()==Meeting) || now_-pulsedAt_ < 66) return;
    pulsedAt_ = now_;
    settled_ = false;
    dirty_ = true;
}
void Ui::paintPulse(Raster &r, Color back, float alpha) const {
    if (view_==&local_ && builtin()==Meeting) {
        if (recorder_.on) pulse_.paintMinute(r,back,alpha,recorded_,false);
        else if (recordEnd_ == Recorder::End::None) Pulse::paintEmpty(r,back,alpha);
        else pulse_.paintWhole(r,back,alpha,!recorder_.waiting ? 1.f : std::max(0,recorder_.sent)/100.f);
    } else if (recorder_.on && robot_ && robot_->reading() && !view_->expanded() && !view_->hasDial())
        pulse_.paintMinute(r,back,alpha,std::max(0,recorded_),true);
}
S Ui::recordedTime() const {
    char time[16];
    const int s = std::max(0,recorded_);
    if (s < 3600) std::snprintf(time,sizeof time,"%02d:%02d",s/60,s%60);
    else std::snprintf(time,sizeof time,"%d:%02d:%02d",s/3600,s/60%60,s%60);
    return time;
}
void Ui::tickRecorder(uint32_t now) {
    if (!recorder_.on) return;
    const int seconds = int((now-recordingSince_)/1000);
    if (seconds == recorded_) return;
    recorded_ = seconds;
    if (view_==&local_ && builtin()==Meeting) {
        if (!refresh_ && !local_.setText("clock",recordedTime().c_str())) refresh_ = true;
    } else {
        settled_ = false;
        dirty_ = true;
    }
}

void Ui::showMaze() {
    maze.home();
    view_ = &local_;
    paged_ = now_;
    refresh_ = true;
}

void Ui::showPotato() {
    potato.home();
    play(0);
    screen_ = Screen::App;
    direction_ = 0;
    view_ = &local_;
    paged_ = now_;
    refresh_ = true;
}

void Ui::nextPhase(bool reset) {
    phase_ = reset ? 0 : (phase_+1)%8;
    pomodoro_ = Countdown{(phase_==7 ? 15u : phase_%2 ? 5u : 25u)*60000};
}

void Ui::tickLocal(uint32_t now) {
    tickRecorder(now);
    // Fredo's own network lives only while its code is on the screen.
    if (wifi_==Wifi::Setup && !(view_==&local_ && builtin()==Settings && section_==Section::Wifi)) {
        wifi_ = Wifi::Off;
        setup_ = false;
        if (onWifi) onWifi(false);
    }
    // So does a pairing code.
    if (hub_==Hub::Pairing && !(view_==&local_ && builtin()==Settings && section_==Section::Computer)) {
        hub_ = Hub::Unpaired;
        if (onHub) onHub(false);
    }
    if (requick_ && !down_ && showing(Over::Quick)) {
        loadQuick();
        settled_ = false;
    }
    if (view_==&power_ && powerUntil_ && int32_t(now-powerUntil_) >= 0 && !down_) closePower();
    if ((plugged_ || low_) && screen_!=Screen::App && !down_ && !hot()) {
        const bool low = !plugged_;
        plugged_ = low_ = false;
        showPower(low);
    }
    for (auto app : {Timer, Pomodoro}) {
        auto &timer = app==Timer ? timer_ : pomodoro_;
        if (timer.running) {
            timer.remaining = std::max(0, int(int32_t(timer.deadline - now)));
            if (!timer.remaining) {
                timer.running = false;
                if (app==Pomodoro) nextPhase(false);
                timer.alarm = true;
                use();
                if (!hot()) {
                    attend();
                    sound(Sound::Happy);
                }
            }
        }
        if (timer.alarm && screen_==Screen::Face && !down_ && !hot()) {
            timer.alarm = false;
            open(menuCount()-appCount()+app);
            return;
        }
        if (timer.alarm && view_==&local_ && builtin()==app) {
            timer.alarm = false;
            refresh_ = true;
        }
    }
    if (screen_!=Screen::App || (view_ && view_!=&local_)) return;
    if ((builtin()==Clock || builtin()==Calendar) && now-checkedAt_>=1000) {
        checkedAt_ = now;
        const auto timestamp = std::time(nullptr);
        std::tm local{};
        if (localtime_r(&timestamp,&local)) {
            const bool day = local.tm_year!=date_.tm_year || local.tm_yday!=date_.tm_yday;
            if (day || local.tm_hour!=date_.tm_hour || local.tm_min!=date_.tm_min) settled_ = false;
            if (day && builtin()==Calendar && !month_) refresh_ = true;
            date_ = local;
        }
    }
    if (refresh_ && view_==&local_ && !down_) refreshLocal();
}

bool Robot::onboarding(View &view, const S &claude, const S &codex, bool result) {
    Page p;
    const bool failed = claude=="failed" || codex=="failed";
    const bool review = codex=="review";
    const bool found = claude=="ready" || codex=="ready" || claude=="login" || codex=="login";
    if (!result && found) {
        p.text("intro","title","Hola, soy Fredo");
        p.text("hint","label","Avisos y permisos");
        auto toggle = [&](const S &key, const S &name, const S &state) {
            if (state=="ready" || state=="login")
                p.add(key,"toggle",R"("value":true,"label":)" + quote(name + (state=="login" ? " · Login" : "")));
        };
        toggle("claude","Claude Code",claude);
        toggle("codex","Codex",codex);
        p.add("connect","buttons",R"("items":[{"label":"Después"},{"label":"Conectar","tone":"good"}])");
    } else if (review && !failed) {
        p.text("intro","title","Activá Codex");
        if (claude=="configured") p.text("claude","label","Claude Code listo");
        const S steps = "1. En Terminal, ejecutá codex.\n2. Escribí /hooks y pulsá Enter.\n3. Autorizá los de Fredo\nPermissionRequest,\nUserPromptSubmit y Stop.";
        p.add("steps","text","\"lines\":6,\"text\":" + quote(steps));
        p.add("finish","buttons",R"("items":[{"label":"Cerrar"},{"label":"Revisar","tone":"good"}])");
    } else {
        p.text("intro","title",!result ? "Sin agentes" : failed ? "Revisemos" : "¡Listo!");
        if (!result) {
            p.text("hint","text","No detecté Claude Code ni Codex.");
        } else {
            auto status = [&](const S &key,const S &name,const S &state) {
                if (state!="skipped")
                    p.text(key,"label",name + (state=="configured" ? " · Listo" : state=="review" ? " · Pendiente" : " · Error"));
            };
            status("claude","Claude",claude);
            status("codex","Codex",codex);
            if (review) p.text("hint","text","En Terminal, ejecutá codex. Luego escribí /hooks.");
            else if (!failed) p.text("hint","text","Iniciá una sesión nueva.");
        }
        p.add("finish","buttons",!result || failed || review ?
            R"("items":[{"label":"Cerrar"},{"label":"Revisar","tone":"good"}])" :
            R"("items":[{"label":"Listo","tone":"good"}])");
    }
    return view.load(p.build().c_str(),0);
}

// The hub's own app (packages/hub/src/notes.ts): a row opens its note, to read or delete it.
constexpr const char *notesApp = "fredo-notas";

Robot::Robot(Ui &owner, Sender fn) : ui(owner), send(fn) {
    ui.robot_ = this;
    mail.context = this;
    mail.onChange = [](const char *key,int i,double,void *ctx) {
        static_cast<Robot *>(ctx)->changed(key,i);
    };
    // A cut text on a ring, list or timer opens its whole text; in a view, the
    // tapped title or text opens its own.
    content.context = this;
    content.onChange = [](const char *key,int index,double,void *ctx) {
        auto *robot = static_cast<Robot *>(ctx);
        if ((robot->mode=="ring" || robot->mode=="list" || robot->mode=="focus" || robot->mode=="record") &&
            !robot->detail.empty())
            robot->content.expand(robot->detail.c_str());
        else if (const char *text = robot->content.cutText(key))
            robot->content.expand(text);
        else if (robot->mode=="module" && robot->module==notesApp)
            robot->openNote(key[0]=='!' ? S(key)+std::to_string(index) : S(key));
        else if (robot->mode=="view" && robot->onViewTap)
            robot->onViewTap(key, index, robot->tapContext);
    };
}
Robot::~Robot() {
    ui.robot_ = nullptr;
    if (ui.view_ == &content || ui.view_ == &mail) ui.action(Action::Back);
}
void Robot::home() {
    ui.potato.home();
    opened.clear();
    under = nullptr;
    mode.clear();
    module.clear();
    progress = -1;
    back.clear();
    ui.view_ = nullptr;
    ui.screen_ = Screen::Face;
    ui.down_ = false;
    ui.aimX_ = ui.aimY_ = 0;
    ui.play(0);
}
void Robot::listen(bool on) {
    if (on == hearing) return;
    if (on && ringing()) postpone();
    hearing = on;
    if (on) {
        if (reading()) closeMail();
        home();
    }
    ui.settled_ = false;
    ui.dirty_ = true;
}
bool Robot::display(const S &spec, const S &emotion) {
    if (!content.load(spec.c_str(),ui.now_)) return false;
    content.collapse();
    mood = emotion;
    content.navigation = 0;
    if (reading()) {
        under = &content;
        origin = Screen::App;
    } else {
        ui.showView(content);
        if (!mood.empty()) ui.express(mood.c_str());
    }
    return true;
}
void Robot::openNote(const S &key) {
    if (key == "!note1") {
        // It leaves right away, and the computer hears of it now or when it comes back.
        send("{\"type\":\"forget\",\"id\":"+quote(note)+"}");
        forgotten.push_back(note);
        hideForgotten(modules,false);
        eraseIf(reminders,[&](auto &r){ return r.id=="reminder-"+note; });
        store();
        dropOwn();
        storeApps();
    }
    if (key[0] == '!') { openModule(ui.selected_); return; }
    const S text = content.prop(key.c_str(),"detail"), when = content.prop(key.c_str(),"subtitle"), at = content.prop(key.c_str(),"time");
    if (text.empty()) return;
    note = key;
    Page p;
    p.align = "center";
    p.gap = "lg";
    p.text("when","label",at.empty() ? when : when+" · "+at);
    const float wide = textWidth(text)*27/22;
    p.add("title","title","\"text\":"+quote(text)+",\"expand\":true,\"lines\":"+std::to_string(wide<=240 ? 1 : wide<=460 ? 2 : 3));
    p.add("!note","buttons",R"("items":[{"label":"Volver","tone":"neutral"},{"label":"Borrar","tone":"bad"}])");
    display(p.build());
}
bool Robot::openModule(int index) {
    if (index < 0 || index >= int(saved())) {
        mode.clear();
        module.clear();
        return false;
    }
    auto &m = modules[index];
    mode = "module";
    module = m.id;
    progress = -1;
    if (ui.device && !linked && !m.source.empty() && !m.alone) {
        Page p;
        p.align = "center";
        p.add("icon","icon",R"("name":"monitor")");
        p.text("title","title","Conectate a la Mac");
        p.add("hint","text",R"("lines":2,"text":"Esta app necesita tu Mac para tener los datos.")");
        display(p.build());
        return true;
    }
    if (!display(m.view,m.mood)) {
        Page p;
        p.text("error","title","Vista incompatible");
        display(p.build());
        return true;
    }
    showAge();
    askAt = ui.now_;
    return true;
}
Robot::Module Robot::moduleFrom(const S &text) {
    fredo_wire_json::Document d;
    d.Parse<fredo_wire_json::kParseIterativeFlag>(text.c_str());
    Module m;
    if (d.HasParseError() || !field(d,"view").IsObject()) return m;
    m = {str(d,"id"),str(d,"icon"),str(d,"monogram",first(str(d,"name"),2)),json(field(d,"view")),emotion(d),str(d,"mood"),{}};
    if (field(d,"source").IsObject()) m.source = json(field(d,"source")), m.alone = live::alone(m.source);
    m.made = int64_t(number(d,"made"));
    // The hub's: "2026-12-25T15:21:20.741Z".
    int year, month, day, hour, minute, second;
    if (std::sscanf(str(d,"updatedAt").c_str(),"%d-%d-%dT%d:%d:%d",&year,&month,&day,&hour,&minute,&second)==6) {
        const int y = year-(month<=2), m0 = month+(month>2 ? -3 : 9);
        const int64_t days = 365LL*y+y/4-y/100+y/400+(153*m0+2)/5+day-1-719468;
        m.made = days*86400+hour*3600+minute*60+second;
    }
    return m;
}
void Robot::storeApps() {
    S text = R"({"modules":[)";
    for (auto &m : modules)
        text += S(&m==&modules.front()?"":",")+"{\"id\":"+quote(m.id)+",\"icon\":"+quote(m.icon)+",\"monogram\":"+quote(m.initials)+
                (m.fixed.empty()?"":",\"mood\":"+quote(m.fixed))+(m.source.empty()?"":",\"source\":"+m.source)+
                ",\"made\":"+std::to_string(m.made)+",\"view\":"+m.view+"}";
    text += R"(],"forgotten":[)";
    for (auto &id : forgotten) text += S(&id==&forgotten.front()?"":",")+quote(id);
    text += "]}";
    const size_t mark = std::hash<S>{}(text);
    if (mark == keptApps) return;
    keptApps = mark;
    if (keepApps) keepApps(text);
}
void Robot::rememberApps(const S &text) {
    fredo_wire_json::Document d;
    d.Parse<fredo_wire_json::kParseIterativeFlag>(text.c_str());
    if (d.HasParseError()) return;
    auto &all = field(d,"modules"), &gone = field(d,"forgotten");
    if (!all.IsArray() || !gone.IsArray()) return;
    for (auto &v : all.GetArray())
        if (auto m = moduleFrom(json(v)); !m.id.empty()) modules.push_back(std::move(m));
    for (auto &v : gone.GetArray()) if (v.IsString()) forgotten.push_back(v.GetString());
    keptApps = std::hash<S>{}(text);
    ui.selected_ = 0;
    ui.settled_ = false;
    ui.dirty_ = true;
}
// The notes app without what was deleted here. Synced: the list just came from the computer.
void Robot::hideForgotten(std::vector<Module> &all, bool synced) {
    auto app = std::find_if(all.begin(),all.end(),[](auto &m){ return m.id==notesApp; });
    if (forgotten.empty()) return;
    fredo_wire_json::Document d;
    if (app!=all.end()) d.Parse<fredo_wire_json::kParseIterativeFlag>(app->view.c_str());
    if (app==all.end() || d.HasParseError() || !d.IsObject()) { forgotten.clear(); return; }
    auto &rows = const_cast<J &>(field(field(field(d,"elements"),"list"),"children"));
    auto at = [&](const S &id) -> const J * {
        if (rows.IsArray()) for (auto &v : rows.GetArray()) if (v.IsString() && id==v.GetString()) return &v;
        return nullptr;
    };
    if (synced) eraseIf(forgotten,[&](auto &id){
        // The first list after a while away does not know yet. Later, it is there because it could not go.
        if (!at(id) || !resend) return true;
        send("{\"type\":\"forget\",\"id\":"+quote(id)+"}");
        return false;
    });
    bool any = false;
    for (auto &id : forgotten)
        if (auto *row = at(id)) rows.Erase(row), any = true;
    if (!any) return;
    app->view = rows.Empty() ? S(R"({"root":"root","elements":{"root":{"type":"center","props":{"align":"center"},"children":["icon","title","text"]},"icon":{"type":"icon","props":{"name":"pencil-line","tone":"warm"},"children":[]},"title":{"type":"title","props":{"text":"Sin notas"},"children":[]},"text":{"type":"text","props":{"text":"Decime «anotá que…» o «recordame mañana a las 9…»","lines":3},"children":[]}}})")
                             : json(d);
}
void Robot::fresh(const S &id, const S &view) {
    asking = false;
    auto it = std::find_if(modules.begin(),modules.end(),[&](auto &m){ return m.id==id; });
    const bool shown = it!=modules.end() && mode=="module" && module==id;
    askAt = ui.now_ + (view.empty() ? 20000 : 60000);
    if (view.empty() || it==modules.end()) return;
    fredo_wire_json::Document d;
    d.Parse<fredo_wire_json::kParseIterativeFlag>(("{\"view\":"+view+"}").c_str());
    if (d.HasParseError()) return;
    it->view = view;
    it->made = time();
    if (it->fixed.empty()) it->mood = emotion(d);
    storeApps();
    if (!shown || !content.load(view.c_str(),ui.now_)) return;
    ui.settled_ = false;
    ui.dirty_ = true;
}
// The one on the screen: the newest it can get, and how old it is if it cannot.
void Robot::keepFresh(uint32_t now) {
    if (mode!="module" || ui.view_!=&content) return;
    auto it = std::find_if(modules.begin(),modules.end(),[&](auto &m){ return m.id==module; });
    if (it==modules.end() || !it->alone) return;
    if (now-agedAt >= 30000) showAge();
    if (!fetch || asking || int32_t(now-askAt) < 0) return;
    const auto clock = time();
    if (clock && it->made && clock-it->made < 60) { askAt = now+uint32_t(60-(clock-it->made))*1000; return; }
    asking = true;
    fetch(it->id,it->source);
}
// "Coinbase · 09:51" becomes "Coinbase · hace 3 h": an old price must not pass for a new one.
void Robot::showAge() {
    agedAt = ui.now_;
    auto it = std::find_if(modules.begin(),modules.end(),[&](auto &m){ return m.id==module; });
    const auto clock = time();
    if (it==modules.end() || !it->alone || !it->made || !clock || clock-it->made < stale) return;
    fredo_wire_json::Document d;
    d.Parse<fredo_wire_json::kParseIterativeFlag>(it->view.c_str());
    if (d.HasParseError()) return;
    auto &text = const_cast<J &>(field(field(field(field(d,"elements"),"n4"),"props"),"text"));
    if (!text.IsString()) return;
    const S made(text.GetString()), aged = made.substr(0,made.find(" · "))+" · "+live::ago(clock-it->made);
    if (aged == content.prop("n4","text")) return;
    text.SetString(aged.c_str(),d.GetAllocator());
    content.load(json(d).c_str(),ui.now_);
    ui.settled_ = false;
    ui.dirty_ = true;
}
void Robot::showList() {
    Page p;
    int pages = (int(rows.size())+2)/3;
    listPage = (listPage+pages)%pages;
    if (!caption.empty()) p.add("heading","title","\"text\":"+quote(caption)+",\"expand\":true");
    for (int i = 3*listPage; i < std::min(int(rows.size()),3*listPage+3); ++i)
        p.add("r"+std::to_string(i),"row",rows[i]+",\"expand\":true");
    if (pages > 1) p.text("page","label",std::to_string(listPage+1)+" / "+std::to_string(pages));
    display(p.build());
}
void Robot::clock(uint32_t now) {
    const bool focus = mode == "focus";
    uint32_t elapsed = (now-start)/1000;
    uint32_t seconds = focus ? duration - std::min(duration,elapsed) : elapsed;
    if (seconds == lastSecond) return;
    bool started = lastSecond != UINT32_MAX;
    lastSecond = seconds;
    char time[32];
    std::snprintf(time,sizeof time,"%02u:%02u",unsigned(seconds/60),unsigned(seconds%60));
    if (started && ui.view_ == &content && content.setText("clock",time)) return;
    Page p;
    p.add("icon","icon",focus ? R"("name":"clock")" : R"("name":"mic","tone":"bad")");
    if (!caption.empty()) p.add("title","title","\"text\":"+quote(caption)+",\"expand\":true");
    p.text("clock","title",time);
    if (!focus) p.add("rec","tag",R"("text":"Grabando","tone":"bad")");
    display(p.build());
}

bool Robot::handle(const S &raw, uint32_t now) {
    screenCommand = false;
    if (ui.hot() || !held.empty()) { // a round is short: everything waits for its end, in order
        if (held.size() == 64) held.erase(held.begin());
        held.push_back(raw);
        return true;
    }
    fredo_wire_json::MemoryPoolAllocator<> pool(4096);
    fredo_wire_json::Document d(&pool);
    d.Parse<fredo_wire_json::kParseIterativeFlag | fredo_wire_json::kParseValidateEncodingFlag>(raw.c_str());
    if (d.HasParseError() || !d.IsObject()) return false;
    const S type = str(d,"type");
    if (type == "offline") {
        // What the board reminds of does not need the computer.
        const int open = current();
        if (reading() && (open<0 || !reminder(opened))) closeMail();
        eraseIf(inbox,[&](auto &item){ return !reminder(item.id); });
        for (auto &item : inbox) item.own = true;
        if (reading()) showMail();
        schedule(now);
        status.clear();
        working = false;
        ui.setAssistants({},"");
        ui.settled_ = false;
        linked = false;
        resend = true;
        if (ui.device && mode=="module" && ui.view_==&content) openModule(ui.selected_); // it may need the computer
        return true;
    }
    if (type == "status" || type == "inbox") linked = true;
    if (type == "assistants") {
        auto &all = field(d,"assistants");
        if (!all.IsArray()) return false;
        std::vector<Ui::Assistant> next;
        for (auto &a : all.GetArray()) next.push_back({str(a,"id"),str(a,"name"),str(a,"model")});
        ui.setAssistants(std::move(next),str(d,"selected"));
        return true;
    }
    if (type == "status") {
        status = str(d,"state");
        taskWho = str(d,"who");
        if (!taskWho.empty()) {
            auto ago = [&](const char *key) {
                auto &ms = field(d,key);
                return now - (ms.IsNumber() ? uint32_t(std::clamp(ms.GetDouble(),0.,8.64e7)) : 0);
            };
            const S where = str(d,"where");
            auto &others = field(d,"more");
            const S more = others.IsInt() && others.GetInt()>0 ? " +"+std::to_string(others.GetInt()) : "";
            taskWho = fit(where.empty() ? taskWho : taskWho+" · "+where, 236-textWidth(more))+more;
            taskDoing = fit(str(d,"doing"),220);
            taskSince = ago("ms");
            taskNews = ago("quiet");
        }
        if (status == "answering") {
            ui.express("happy");
            status = "idle";
        }
        ui.settled_ = false;
        return true;
    }
    if (type == "working") {
        const bool on = field(d,"on").IsTrue();
        if (on && !working) workingSince = now;
        // It began before he connected.
        if (auto &ms = field(d,"ms"); on && ms.IsNumber()) workingSince = now - uint32_t(std::clamp(ms.GetDouble(),0.,8.64e7));
        working = on;
        S text = str(d,"doing"), heard = str(d,"heard");
        quoted = text.empty() && !heard.empty();
        if (quoted) text = "\"" + heard + "\"";
        std::replace(text.begin(),text.end(),'\n',' ');
        // It goes where the round screen gets narrower.
        constexpr float width = 220, below = 168;
        const S close = quoted ? "…\"" : "…";
        auto cut = [&](const S &all, float most) { return fit(all,most,close); };
        doing = cut(text,width);
        place = fit(str(d,"where"),130);
        upper = lower = "";
        if (textWidth(text) > width) {
            size_t end = 0;
            for (size_t at; (at = text.find(' ',end+1)) != S::npos && textWidth(text.substr(0,at)) <= width;) end = at;
            if (end) upper = text.substr(0,end), lower = cut(text.substr(end+1),below);
        }
        ui.settled_ = false;
        return true;
    }
    if (type == "modules") {
        auto &all = field(d,"modules");
        if (!all.IsArray()) return false;
        std::vector<Module> next;
        for (auto &m : all.GetArray()) {
            if (!field(m,"view").IsObject()) continue;
            next.push_back(moduleFrom(json(m)));
            // What the board got by itself may be newer.
            auto &one = next.back();
            for (auto &old : modules)
                if (one.alone && old.id==one.id && old.source==one.source && old.made>one.made)
                    one.view = old.view, one.mood = old.mood, one.made = old.made;
        }
        linked = true;
        hideForgotten(next,true);
        resend = false;
        const int delta = int(next.size()) - int(saved());
        modules.swap(next);
        storeApps();
        if (ui.screen_ == Screen::Menu || (ui.screen_ == Screen::Face && delta) || (reading() && origin==Screen::Menu)) {
            ui.down_ = false;
            ui.offset_ = ui.target_ = 0;
            ui.selected_ = 0;
        } else {
            ui.selected_ = std::max(0,ui.selected_ + delta);
            ui.oldApp_ = ui.selected_;
            ui.target_ = std::min(ui.target_,ui.scrollLimit());
        }
        if (mode == "module" && (ui.view_ == &content || under == &content)) {
            auto it = std::find_if(modules.begin(),modules.end(),[&](auto &m){return m.id==module;});
            if (it != modules.end()) {
                ui.selected_ = int(it-modules.begin());
                openModule(ui.selected_);
            } else {
                if (reading()) closeMail();
                ui.action(Action::Back);
            }
        }
        ui.settled_ = false;
        ui.dirty_ = true;
        return true;
    }
    if (type == "reminders") {
        auto &all = field(d,"items");
        if (!all.IsArray()) return false;
        std::vector<Reminder> next;
        for (auto &v : all.GetArray()) {
            Reminder r = reminderFrom<Reminder>(v);
            if (r.id.empty() || r.due <= 0) continue;
            if (std::any_of(forgotten.begin(),forgotten.end(),[&](auto &id){ return r.id=="reminder-"+id; })) continue;
            // The same one, as it was: how many times it rang.
            if (auto *old = reminder(r.id); old && old->due==r.due) r.rings = old->rings, r.quiet = old->quiet;
            next.push_back(std::move(r));
        }
        // What they answered here stands until the computer has it too.
        eraseIf(settled,[&](auto &s){
            auto it = std::find_if(next.begin(),next.end(),[&](auto &r){ return r.id==s.id; });
            if (it==next.end() || (s.due && it->due>=s.due)) return true;
            if (!s.due) next.erase(it);
            else {
                it->due = s.due;
                if (auto *old = reminder(s.id)) it->rings = old->rings;
            }
            return false;
        });
        reminders.swap(next);
        for (auto &s : settled) tell(s);
        store();
        dropOwn();
        return true;
    }
    if (type == "inbox") {
        auto &all = field(d,"items");
        if (!all.IsArray()) return false;
        std::vector<Item> next;
        for (auto &v : all.GetArray()) {
            if (str(v,"id").empty()) continue;
            bool ask = str(v,"kind") == "ask";
            next.push_back({str(v,"id"),str(v,"source"),str(v,"title"),str(v,ask?"detail":"subtitle"),
                            str(v,"label"),ask,field(v,"priority").IsTrue(),{}});
            if (!ask) next.back().action = str(v,"action");
            auto &options = field(v,"options");
            if (ask && options.IsArray())
                for (auto &o : options.GetArray())
                    if (o.IsString() && next.back().options.size() < 4) next.back().options.push_back(o.GetString());
        }
        // The computer may not know yet what they answered here, nor what is already ringing.
        eraseIf(next,[&](auto &item){
            return std::any_of(settled.begin(),settled.end(),[&](auto &s){ return s.id==item.id && (!s.due || s.due>time()); });
        });
        for (auto &item : inbox)
            if (item.own && std::none_of(next.begin(),next.end(),[&](auto &n){ return n.id==item.id; })) next.insert(next.begin(),item);
        bool arrived = next.size() > inbox.size();
        // A new question (an approval from Claude or another agent) opens by itself;
        // cards, like a chat message, wait behind the badge.
        S question;
        for (auto &item : next)
            if (item.ask && !reminder(item.id) && std::none_of(inbox.begin(),inbox.end(),[&](auto &old){ return old.id==item.id; })) {
                question = item.id;
                break;
            }
        if (!question.empty()) ui.use(); // it turns the screen on
        // A card with the same source and title replaces the one being read (it gets a
        // new id): follow it from its first page instead of closing the mailbox.
        S source, title;
        if (int i=current(); i>=0) { source=inbox[i].source; title=inbox[i].title; }
        inbox.swap(next);
        if (reading()) {
            if (current()<0 && !title.empty())
                for (auto &item : inbox)
                    if (!item.ask && item.source==source && item.title==title) { opened=item.id; break; }
            if (int i=current(); i>=0 && !inbox[i].ask && !question.empty()) opened = question;
            if (!question.empty()) ui.sound(Sound::Question);
            if (current()<0) closeMail();
            else showMail();
        } else if (!question.empty()) {
            under = ui.view_;
            origin = ui.screen_;
            opened = question;
            showMail();
            ui.sound(Sound::Question);
        } else if (arrived) {
            // Fredo's own move, not an emotion: the face keeps what it was doing.
            ui.attend();
            reminded = 0;
        }
        schedule(now);
        ui.settled_ = false;
        ui.dirty_ = true;
        return true;
    }
    screenCommand = true;
    if (type == "face" || type == "clear" || (type=="record" && str(d,"action")=="stop")) {
        home();
        if (type=="face") {
            back = str(d,"back");
            reaction = now;
            reactionMs = uint32_t(std::clamp(number(d,"ms",1300),1.,4294967295.));
            return ui.express(str(d,"emotion").c_str());
        }
        return true;
    }
    if (type != "view" && type != "ring" && type != "list" && type != "focus" && type != "record")
        return false;
    back.clear();
    module.clear();
    mode = type;
    progress = -1;
    if (type == "view") {
        progress = float(number(d,"progress",-1));
        if (display(json(field(d,"view")),emotion(d))) return true;
        if (field(d,"fallback").IsObject() && display(json(field(d,"fallback")),emotion(d))) return true;
        Page error;
        error.text("heading","title","Vista incompatible");
        error.text("hint","text","Reducí el contenido de esta pantalla.");
        display(error.build());
        return false;
    }
    if (type == "ring") {
        Page p;
        detail = first(str(d,"label"),600);
        const S label = first(detail,64);
        if (!label.empty()) p.add("label","title","\"text\":"+quote(label)+",\"expand\":true");
        p.add("progress","progressRing","\"unit\":\"%\",\"tone\":\"good\",\"value\":"+std::to_string(100*number(d,"value")));
        return display(p.build());
    }
    if (type=="list") {
        auto &items = field(d,"items");
        if (!items.IsArray() || items.Empty()) return false;
        caption = first(str(d,"title"),64);
        detail = first(str(d,"title"),600);
        if (!detail.empty()) detail += "\n";
        rows.clear();
        for (auto &v:items.GetArray()) {
            const S time = first(str(v,"time"),20), label = first(str(v,"label"),600);
            detail += (detail.empty() ? "" : "\n") + (time.empty() ? label : time + "  " + label);
            rows.push_back("\"title\":"+quote(first(str(v,"label"),80))+",\"trailing\":"+quote(first(str(v,"time"),20))+
                           (field(v,"dim").IsTrue()?",\"dim\":true":""));
        }
        listPage = 0;
        showList();
        return true;
    }
    start = now;
    duration = uint32_t(std::clamp(number(d,"seconds"),0.,4294967295.));
    lastSecond = UINT32_MAX;
    detail = first(str(d,"label",type=="focus"?"Concentración":"Nota de voz"),600);
    caption = first(detail,64);
    // A new timer must replace the previous title and icon even at the same second.
    clock(now);
    return true;
}

int Robot::current() const {
    for (int i=0; i<int(inbox.size()); ++i)
        if (inbox[i].id == opened) return i;
    return -1;
}
int64_t Robot::time() const {
    const auto now = int64_t(wall());
    return now > 1700000000 ? now : 0;
}
Robot::Reminder *Robot::reminder(const S &id) {
    for (auto &r : reminders) if (r.id==id) return &r;
    return nullptr;
}
void Robot::remember(const S &text) {
    fredo_wire_json::Document d;
    d.Parse(text.c_str());
    if (d.HasParseError()) return;
    auto &items = field(d,"items"), &done = field(d,"done");
    if (!items.IsArray() || !done.IsArray()) return;
    for (auto &v : items.GetArray()) reminders.push_back(reminderFrom<Reminder>(v));
    for (auto &v : done.GetArray()) settled.push_back({str(v,"id"),int64_t(number(v,"due")),field(v,"missed").IsTrue()});
    kept = text;
}
void Robot::store() {
    S text = R"({"items":[)";
    for (auto &r : reminders) {
        S options;
        for (auto &o : r.options) options += (options.empty()?"":",")+quote(o);
        text += S(&r==&reminders.front()?"":",")+"{\"id\":"+quote(r.id)+",\"source\":"+quote(r.source)+",\"title\":"+quote(r.title)+
                ",\"options\":["+options+"],\"due\":"+std::to_string(r.due)+"}";
    }
    text += R"(],"done":[)";
    for (auto &s : settled)
        text += S(&s==&settled.front()?"":",")+"{\"id\":"+quote(s.id)+",\"due\":"+std::to_string(s.due)+(s.missed?",\"missed\":true}":"}");
    text += "]}";
    if (text == kept) return;
    kept = text;
    if (keep) keep(kept);
}
void Robot::tell(const Settled &one) {
    send("{\"type\":\"reminder\",\"id\":"+quote(one.id)+",\"due\":"+(one.due?std::to_string(one.due):S("null"))+(one.missed?",\"missed\":true}":"}"));
}
// They answered it here. `due` 0: read. It leaves the screen now, with or without the computer.
void Robot::settle(S id, int64_t due, bool missed) {
    if (ring==id) ring.clear();
    if (due) {
        if (auto *r = reminder(id)) r->due = due, r->quiet = false;
    } else eraseIf(reminders,[&](auto &r){ return r.id==id; });
    eraseIf(settled,[&](auto &s){ return s.id==id; });
    settled.push_back({id,due,missed});
    store();
    eraseIf(inbox,[&](auto &item){ return item.id==id; });
    if (opened==id) {
        opened = before;
        if (current()<0) closeMail();
        else showMail();
    } else if (reading()) showMail();
    else schedule(ui.now_);
    before.clear();
    tell(settled.back());
    ui.settled_ = false;
    ui.dirty_ = true;
}
void Robot::postpone() {
    auto *r = reminder(ring);
    if (!r) return;
    r->rings = 0;
    if (time()) settle(ring,time()+snoozeSeconds);
    else { // he has no clock, so the computer rang: it knows when
        r->quiet = true;
        send("{\"type\":\"answer\",\"id\":"+quote(ring)+",\"approved\":true,\"choice\":0}");
        ring.clear();
    }
}
// What only the board had put in the mailbox leaves with its reminder.
void Robot::dropOwn() {
    const auto gone = eraseIf(inbox,[&](auto &item){
        auto *r = item.own ? reminder(item.id) : nullptr;
        return item.own && (!r || r->due>time());
    });
    if (!gone) return;
    if (reading()) {
        if (current()<0) closeMail();
        else showMail();
    }
    ui.settled_ = false;
    ui.dirty_ = true;
}
// Like a phone's alarm: it rings until a button, or for a minute, and then it comes back later.
void Robot::alarms(uint32_t now) {
    if (hearing) return;
    const auto clock = time();
    for (auto &r : reminders)
        if (clock && r.due<=clock && std::none_of(inbox.begin(),inbox.end(),[&](auto &item){ return item.id==r.id; })) {
            inbox.insert(inbox.begin(),{r.id,r.source,r.title,"","",true,false,r.options,true});
            if (reading()) showMail();
            schedule(now);
        }
    if (ringing() && (!reminder(ring) || std::none_of(inbox.begin(),inbox.end(),[&](auto &item){ return item.id==ring; }))) ring.clear();
    if (!ringing())
        for (auto &item : inbox)
            if (auto *r = reminder(item.id); r && !r->quiet) {
                ring = item.id;
                ringSince = ringAt = now;
                before = opened;
                ++r->rings;
                break;
            }
    if (!ringing()) return;
    // Nothing but its buttons takes it off the screen: not what an agent shows, for one.
    if (!reading() || ringSince==now) {
        if (!reading()) {
            under = ui.view_;
            origin = ui.screen_;
        }
        opened = ring;
        showMail();
    }
    if (now-ringSince >= ringMs) {
        auto *r = reminder(ring);
        if (r->rings<mostRings && clock) settle(ring,clock+snoozeSeconds,true);
        else {
            r->quiet = true;
            ring.clear();
        }
        return;
    }
    ui.use();
    if (int32_t(now-ringAt) < 0) return;
    ringAt = now + 2200;
    ui.sound(Sound::Alarm);
}
void Robot::mailbox() {
    if (ringing()) { postpone(); return; }
    if (reading()) { closeMail(); return; }
    if (inbox.empty()) return;
    under = ui.view_;
    origin = ui.screen_;
    opened = inbox.front().id;
    showMail();
}
// "15:00" for a reminder: this board's own, or what the computer says. Empty for the rest.
S Robot::hour(const Item &item) {
    if (auto *r = reminder(item.id); r && r->due) {
        const std::time_t due = r->due;
        std::tm at{};
        char text[6];
        if (localtime_r(&due,&at) && std::strftime(text,sizeof text,"%H:%M",&at)) return text;
    }
    return item.id.rfind("reminder-",0)==0 && item.detail.size()==5 && item.detail[2]==':' ? item.detail : "";
}
void Robot::showMail() {
    int i = current();
    if (i < 0) return;
    waiting = false;
    auto &item = inbox[i];
    Page p;
    // Who, and which of how many. The agents' source carries the session: only their name shows.
    const bool choices = item.ask && item.options.size() >= 2;
    if (const S at = choices ? hour(item) : S(); !at.empty()) {
        // A reminder looks like a clock: its hour, what it is, and its two buttons.
        p.align = "center";
        p.gap = "md";
        p.add("time","clock","\"time\":"+quote(at)+",\"tone\":\"warm\"");
        const int lines = textWidth(item.title)*27/22 <= 240 ? 1 : 2;
        p.add("title","title","\"text\":"+quote(item.title)+",\"expand\":true,\"lines\":"+std::to_string(lines));
        p.add("answer","buttons","\"items\":[{\"label\":"+quote(first(item.options[0],16))+",\"tone\":\"neutral\"},{\"label\":"+
              quote(first(item.options[1],16))+",\"tone\":\"info\",\"solid\":true}]");
        full = item.title;
        present(p.build(),i,true);
        return;
    }
    S who = first(item.label.empty()?item.source:item.label,20);
    for (auto &[source,name] : {std::pair{"claude-code:","Claude Code"},{"codex:","Codex"},{"hermes:","Hermes"},{"openclaw:","OpenClaw"}})
        if (item.source.rfind(source,0)==0) who = name;
    if (inbox.size()>1) who += (who.empty()?"":" · ") + std::to_string(i+1) + "/" + std::to_string(unread());
    p.align = "center";
    p.text("source","label",who);
    // The item shows a few lines; the rest is a tap away in the "Ver más" panel.
    S body = item.detail, shown = body;
    bool cut = false;
    if (choices) {
        // The buttons already say the options that the text repeats ("1. GitHub — A PR").
        shown.clear();
        for (size_t at=0; at<body.size();) {
            const size_t end = std::min(body.find('\n',at),body.size());
            const S line = body.substr(at,end-at);
            at = end+1;
            bool option = false;
            for (size_t o=0; o<item.options.size() && !option; ++o) {
                const S head = std::to_string(o+1)+". "+item.options[o];
                option = line==head || line.rfind(head+" — ",0)==0;
                cut = cut || (option && line!=head);
            }
            if (!option) shown += (shown.empty()?"":"\n")+line;
        }
    }
    const S title = first(item.title,22);
    if (title != item.title || title.find_first_of("\r\n")!=S::npos) {
        body = item.title + (body.empty() ? "" : "\n\n" + body);
        shown = item.title + (shown.empty() ? "" : "\n\n" + shown);
    } else p.text("title","title",title);
    for (auto &ch:shown) if ((unsigned char)ch < 32) ch=' ';
    const bool box = item.ask && !choices;
    const float width = columnWidth - (box ? 2*boxPad : 0);
    const size_t most = choices ? 2 : 3;
    const S link = "…  Ver más";
    // As much of `s` as fits, up to a space or after / - _ in paths and commands.
    auto fit = [](const S &s, float width, bool all) {
        size_t n = 0, word = 0;
        while (n < s.size()) {
            size_t next = n+1;
            while (next<s.size() && (s[next]&0xc0)==0x80) ++next;
            if (textWidth(s.substr(0,next)) > width) return all && word ? word : std::max(n,size_t(1));
            n = next;
            if (std::strchr(" /-_",s[n-1])) word = n;
        }
        return n;
    };
    std::vector<S> lines;
    size_t pos = 0;
    while (pos<shown.size() && lines.size()<most) {
        while (pos<shown.size() && shown[pos]==' ') ++pos;
        const S rest = shown.substr(pos,200);
        const size_t n = fit(rest,width,true);
        if (n) lines.push_back(rest.substr(0,n));
        pos += n;
    }
    cut = cut || pos<shown.size();
    if (cut && !lines.empty()) {
        // LVGL colors "#rrggbb text#": the preview itself must not carry '#'.
        for (auto &line:lines) line.erase(std::remove(line.begin(),line.end(),'#'),line.end());
        auto &last = lines.back();
        last.resize(fit(last,width-textWidth(link)-4,false));
        while (!last.empty() && last.back()==' ') last.pop_back();
        if (pos<shown.size()) last += "…";
    }
    if (!lines.empty()) {
        S preview;
        for (auto &line:lines) preview += (preview.empty()?"":"\n")+line;
        p.add("body","text","\"text\":"+quote(preview)+",\"lines\":"+std::to_string(lines.size())+
              (box?",\"box\":true":"")+(cut?",\"more\":\"Ver más\"":""));
    }
    full = cut ? body : "";
    // The answer is the main action; "Priorizar" is optional, a small link under it.
    p.gap = choices ? "" : "lg"; // room for two rows of options (a view is 300 tall at most)
    if (choices) {
        // The options instead of approve/deny: two rows of two, cut with "…".
        auto button = [&](size_t j, size_t most = 16) {
            const S &o = item.options[j];
            const S label = first(o,most)==o ? o : first(o,most-1)+"…";
            return R"({"label":)"+quote(label)+R"(,"tone":"info"})";
        };
        Page rows;
        rows.add("answer","buttons","\"items\":["+button(0)+","+button(1)+"]");
        if (item.options.size() > 2)
            rows.add("answer2","buttons",item.options.size()>3 ? "\"items\":["+button(2)+","+button(3)+"]"
                                                             : "\"wide\":true,\"items\":["+button(2,24)+"]");
        p.group("answers",rows);
    } else if (item.ask)
        p.add("answer","buttons",R"("items":[{"label":"Rechazar","tone":"neutral"},{"label":"Aprobar","tone":"info","solid":true}])");
    else if (!item.action.empty())
        p.add("dismiss","buttons",R"("items":[{"label":"Leído","tone":"neutral"},{"label":)"+quote(first(item.action,16))+R"(,"tone":"info","solid":true}])");
    else
        p.add("dismiss","buttons",R"("items":[{"label":"Leído","tone":"info"}])");
    if (!item.source.empty() && !reminder(item.id))
        p.add("priority","label",S(R"("text":)")+(item.priority?"\"Desfijar\"":"\"Priorizar\"")+R"(,"press":true)");
    present(p.build(),i,cut);
}
void Robot::present(const S &page, int i, bool cut) {
    if (!mail.load(page.c_str(),ui.now_)) { closeMail(); return; }
    // An update keeps the open panel on the same item; another item closes it.
    if (mail.expanded()) {
        if (cut && fullId==inbox[i].id) mail.expand(full.c_str(), true);
        else mail.collapse();
    }
    mail.page=i;
    mail.pages=int(inbox.size());
    ui.showView(mail);
}
// Reminders while something waits and the mailbox is closed.
void Robot::schedule(uint32_t now) {
    bool question = false;
    for (auto &item : inbox) question = question || item.ask;
    remindAt = inbox.empty() || reading() ? 0 : now + Ui::remindMs(question, reminded);
    if (remindAt == 0 && !inbox.empty() && !reading()) remindAt = 1; // 0 means none
}
void Robot::closeMail() {
    opened.clear();
    mail.collapse();
    schedule(ui.now_);
    waiting = false;
    ui.view_ = under;
    under = nullptr;
    ui.screen_ = origin;
    ui.down_ = false;
    ui.paged_ = ui.now_;
    ui.play(0);
    if (ui.view_==&content && !mood.empty()) ui.express(mood.c_str());
}
void Robot::changed(const char *key, int index) {
    int i = current();
    if (i<0 || waiting || ui.now_-ui.paged_<240) return;
    auto &item = inbox[i];
    S name(key);
    if ((name=="body" && !full.empty()) || (name=="title" && mail.cutText(key))) name = "more";
    if (name=="more") {
        fullId = item.id;
        mail.expand(full.c_str());
        return;
    }
    if (name=="priority" && !item.source.empty()) {
        send("{\"type\":\"priority\",\"source\":"+quote(item.source)+",\"on\":"+(item.priority?"false}":"true}"));
    } else if ((name=="answer" || name=="answer2") && item.ask && !item.options.empty()) {
        const size_t choice = size_t(index) + (name=="answer2" ? 2 : 0);
        if (index < 0 || index > 1 || choice >= item.options.size()) return;
        // A reminder's: later, or read.
        if (auto *r = reminder(item.id); r && time()) {
            ui.sound(Sound::Approve);
            r->rings = 0;
            settle(item.id,choice ? 0 : time()+snoozeSeconds);
            return;
        } else if (r) {
            r->quiet = true;
            if (ring==item.id) ring.clear();
        }
        waiting = true;
        ui.sound(Sound::Approve);
        send("{\"type\":\"answer\",\"id\":"+quote(item.id)+",\"approved\":true,\"choice\":"+std::to_string(choice)+"}");
    } else if (name=="answer" && item.ask && (index==0 || index==1)) {
        waiting = true;
        if (index) ui.sound(Sound::Approve);
        send("{\"type\":\"answer\",\"id\":"+quote(item.id)+",\"approved\":"+(index?"true}":"false}"));
    } else if (name=="dismiss" && !item.ask && index==1 && !item.action.empty()) {
        waiting = true;
        ui.sound(Sound::Approve);
        send("{\"type\":\"answer\",\"id\":"+quote(item.id)+",\"approved\":true}");
    } else if (name=="dismiss" && !item.ask) {
        waiting = true;
        send("{\"type\":\"dismiss\",\"id\":"+quote(item.id)+"}");
    }
}
bool Robot::action(Action a) {
    int dir = a==Action::Next || a==Action::Down ? 1 : a==Action::Previous || a==Action::Up ? -1 : 0;
    if (reading()) {
        if (a==Action::Back) {
            if (mail.expanded()) mail.collapse();
            else if (ringing()) postpone();
            else closeMail();
        }
        else if (mail.expanded()) {
            // The open panel takes the arrows to scroll.
            if (a==Action::Up || a==Action::Down) mail.scroll(dir*60.f);
        } else if (dir && !waiting) {
            int n=int(unread());
            opened=inbox[(current()+dir+n)%n].id;
            showMail();
        }
        return true;
    }
    if (ui.view_ == &content && content.expanded()) {
        // The open panel takes back to close and the arrows to scroll.
        if (a==Action::Back) content.collapse();
        else if (a==Action::Up || a==Action::Down) content.scroll(dir*60.f);
        return true;
    }
    if (ui.view_ == &content) {
        if (a==Action::Back) {
            if (mode!="module") { home(); return true; }
            mode.clear();
            module.clear();
            return false;
        }
        if (dir && mode=="list" && rows.size()>3) { listPage+=dir; showList(); }
        if (dir && mode=="module") ui.open(ui.selected_+dir,dir);
        return true;
    }
    if (ui.screen_==Screen::Face && a==Action::Select && unread()) {
        mailbox();
        return true;
    }
    return false;
}
bool Robot::tap(float x,float y) {
    // In the menu only the badge opens the mailbox: the rest of the small head
    // takes you back to the face, which is the menu's only way out.
    bool head = ui.screen_==Screen::Face || (ui.screen_==Screen::Menu ? x<58 && y>140 && y<190 : y<65);
    if (ui.adaptive())
        head=ui.screen_==Screen::Face || (std::abs(x-badgeX)<16 && std::abs(y-badgeY)<16);
    if (!head) return false;
    if (working && ui.screen_==Screen::Face && ui.now_-workingSince>=longMs) {
        send(R"({"type":"talk","state":"stop"})");
        working = false;
        return true;
    }
    if (status=="alert") {
        send(R"({"type":"seen"})");
        status="idle";
        return true;
    }
    if (unread()) { mailbox(); return true; }
    return false;
}
void Robot::update(uint32_t now) {
    if (ui.hot()) return;
    // The result stays a moment before what waited may cover it.
    if (!held.empty() && now-ui.paged_ > 2500) {
        std::vector<S> late;
        late.swap(held);
        for (auto &message : late) handle(message,now);
    }
    alarms(now);
    keepFresh(now);
    if (remindAt && !reading() && !inbox.empty() && int32_t(now-remindAt)>=0) {
        ui.attend();
        ++reminded;
        schedule(now);
    }
    if (!back.empty() && now-reaction>=reactionMs) {
        ui.express(back.c_str());
        back.clear();
    }
    if ((mode=="focus" || mode=="record") && ui.view_==&content) clock(now);
}
bool Robot::badgeOutside() const {
#ifdef FREDO_FLOATING
    return ui.screen_==Screen::Face && !ui.view_ && (status=="alert" || (unread() && !reading()));
#else
    return false;
#endif
}
// The pet's badge outside the head: painted over the body and added to the
// window's shape (the layout's coverage), which ends at the head's outline.
static void paintOutside(Raster &r, float x, float y, float radius, Color c) {
    const float px = x * k, py = y * k, R = radius * k;
    for (int j = std::max(0, int(py - R - 1)); j <= std::min(Raster::N - 1, int(py + R + 1)); ++j)
        for (int i = std::max(0, int(px - R - 1)); i <= std::min(Raster::N - 1, int(px + R + 1)); ++i) {
            const float cover = sat(R - std::hypot(i + .5f - px, j + .5f - py) + .5f);
            if (cover <= 0)
                continue;
            uint8_t &a = r.layout->alpha[j * Raster::N + i];
            const float under = a / 255.f, out = cover + under * (1 - cover);
            auto &d = r.data[j * Raster::N + i];
            d = pack(mix(unpack(d), c, cover / out));
            a = uint8_t(255 * out + .5f);
        }
}
// A light that goes round the rim, so that it shows from the corner of the eye that he is
// at it; under the head, what he heard or what the agent does, and how long it is taking.
void Robot::drawWorking(Raster &r) const {
    const uint32_t ms = ui.now_-workingSince;
    const float in = smooth(ms/300.f);
    constexpr int pieces = 10;
    constexpr float piece = 8*pi/180, turnMs = 1800;
    const float tail = 2*pi*float(ms%uint32_t(turnMs))/turnMs - pi/2;
    for (int i=0;i<pieces;i++) r.arc(202,202,192,tail+i*piece,tail+(i+1)*piece,3,mix(0,0x12e6d9,in*(i+1)/pieces));
    if (r.dry) {
        r.box.add(int(74*k),int(313*k),int(330*k),int(388*k));
        return;
    }
    const bool late = ms>=patienceMs, longer = ms>=longMs;
    const S time = ms<60000 ? std::to_string(ms/1000)+" s" : std::to_string(ms/60000)+" min";
    if (longer) {
        ui.write(r,(doing.empty() ? S("Sigo en eso") : doing).c_str(),202,321,quoted?0x96c9e6:0xfff3dd);
        ui.write(r,(place.empty() ? time : place+" · "+time).c_str(),202,341,0x96c9e6);
        ui.write(r,"Tocá para cancelar",202,361,0x96c9e6);
        return;
    }
    const S line = late||upper.empty() ? doing : upper;
    const S under = late ? time : lower;
    if (!line.empty()) ui.write(r,line.c_str(),202,under.empty()?339:335,quoted&&!longer?0x96c9e6:0xfff3dd);
    if (!under.empty()) ui.write(r,under.c_str(),202,360,0x96c9e6);
}
// Text cut at a width, with something that says so.
Robot::S Robot::fit(const S &all, float most, const S &close) {
    if (textWidth(all) <= most) return all;
    size_t n = 60;
    while (n && textWidth(first(all,n)+close) > most) --n;
    S kept = first(all,n);
    while (!kept.empty() && kept.back()==' ') kept.pop_back();
    return kept+close;
}
// Under the head, who works on the computer and what it does: gears alone, for minutes,
// look like a hang. It is painted again only when it changes: a turn may last long.
void Robot::drawTask(Raster &r, bool shown) {
    if (r.dry) {
        for (auto &line : taskLines) line.clear();
        const uint32_t ms = ui.now_-taskSince, quiet = ui.now_-taskNews;
        if (shown && status=="thinking" && !taskWho.empty() && ms>=taskMs) {
            auto minutes = [](uint32_t ms) {
                const uint32_t m = ms/60000;
                return m<60 ? std::to_string(m)+" min" : std::to_string(m/60)+" h "+std::to_string(m%60)+" min";
            };
            taskLines[0] = taskWho;
            taskLines[1] = quiet>=taskQuietMs ? "Sin novedades hace "+minutes(quiet) : taskDoing.empty() ? "Pensando la respuesta" : taskDoing;
            if (ms>=taskTimeMs) taskLines[2] = minutes(ms);
        }
        const S all = taskLines[0]+'\n'+taskLines[1]+'\n'+taskLines[2];
        if (all!=taskDrawn) r.box.add(int(74*k),int(313*k),int(330*k),int(388*k));
        taskDrawn = all;
        return;
    }
    constexpr float at[] = {326,350,374};
    for (int i=0;i<3;i++)
        if (!taskLines[i].empty()) ui.write(r,taskLines[i].c_str(),202,at[i],i==1?0xfff3dd:0x96c9e6);
}
void Robot::decorate(Raster &r) {
    const bool top=ui.screen_==Screen::App, left=ui.screen_==Screen::Menu;
    const float t=(ui.now_%60000)*.001f;
    const auto *frame = r.layout;
    const float cx=frame ? frame->x : left?28:202, cy=frame ? frame->eyesY : top?27:202;
    // Thinking: the curious face and a question mark the eyes look at (Ui::applyThinking).
    if (ui.screen_==Ui::Screen::Face && !ui.view_) {
        ui.drawGears(r);
        if (working && !hearing && !r.layout) drawWorking(r);
    }
    if (!r.layout) drawTask(r,ui.screen_==Ui::Screen::Face && !ui.view_ && !working && !hearing);
    if (top && ui.view_==&content && progress>=0) {
        if (frame) {
            r.line(cx-25,cy+20,cx+25,cy+20,1.4f,0x21354a);
            if (progress>0) r.line(cx-25,cy+20,cx-25+50*sat(progress),cy+20,1.4f,0x71e2cf);
        } else {
        r.arc(202,202,198,-1.95f,-1.19f,1.5f,0x21354a);
        if (progress>0) r.arc(202,202,198,-1.95f,-1.95f+.76f*sat(progress),1.5f,0x71e2cf);
        }
    }
    const bool playing=ui.playing() || ui.flying();
    // A recording goes on under something else: its time, in red.
    if (ui.recordingElsewhere() && !playing && !r.layout) {
        const float in = smooth((ui.now_-ui.paged_)/195.f);
        if (r.dry) r.box.add(int(150*k),int(362*k),int(254*k),int(386*k));
        else if (in > .9f) {
            r.circle(170,374,4,popCoral);
            ui.write(r,ui.recordedTime().c_str(),208,374,0xfff3dd);
        }
    }
    if (listening() && !playing) for (int side:{-1,1}) for(int j=0;j<3;j++) {
        float x=cx+side*((top?30:left?19:163)+j*(left?3:5));
        if (frame) x=cx+side*((top||left?38:49)+j*4);
        float h=(top||left?4:10)*(1+.58f*std::sin(9*t+j*1.7f));
        r.line(x,cy-h,x,cy+h,left?1:1.6f,0x79eac0);
    }
    // Both cores paint: only the dry run (or the pet) keeps what it works out.
    const bool keep=r.dry||r.layout;
    if (keep) badge.clear();
    const bool mail=unread()&&!reading();
    if (status=="alert" || mail) {
        // The mailbox badge: the count, black on its color (orange when a question
        // waits). Radius 14, like the old virtual robot's badge, on the head's
        // top-right corner: clear of the glint's arc and inside the round screen.
        float x=left?cx:top?cx+32:334, y=left?cy-32:top?cy:74;
        if (playing) { // he is in the middle of the maze
            x=ui.flying() ? 326 : 229;
            y=ui.flying() ? 74 : 173;
        }
        const bool outside=frame && badgeOutside();
        if (frame) {
            x = cx+(top||left ? 42:49);
            y = cy-(top||left ? 0:43);
            // The resting pet: on the head's top-right corner, mostly outside it,
            // like an app icon's badge, so the inside stays free for the face.
            if (outside) {
                x = frame->x + frame->width / 2 - 8;
                y = frame->y - frame->height / 2 + 8;
            }
            badgeX=x; badgeY=y;
        }
        Color color=status=="alert" || (!inbox.empty()&&inbox.front().ask)?0xffb875:0x78e6cf;
        const bool small=top||left;
        float radius=mail?(small?9:14):small?4:8;
        if (outside)
            paintOutside(r,x,y,radius,color);
        else {
            r.circle(x,y,radius+2+1.5f*std::sin(t*5),color,.22f);
            r.circle(x,y,radius,color);
        }
        if (mail && keep) {
            badge=unread()>9?"9+":std::to_string(unread());
            badgeX=x;
            badgeY=y;
            badgeSmall=small;
        }
        // The pulse when Fredo calls for attention: face.json's ripple, as a ring.
        float out, opacity;
        if (ui.ripple(radius,out,opacity))
            r.ring(x,y,out,top||left?1.5f:3.f,color,opacity);
    }
}
}
