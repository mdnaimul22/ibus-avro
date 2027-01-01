imports.gi.versions.Gtk = '3.0';
imports.searchPath.unshift('/usr/share/ibus-avro/src');
imports.searchPath.unshift('./src');
const Gio = imports.gi.Gio;
const Gdk = imports.gi.Gdk;
const GdkPixbuf = imports.gi.GdkPixbuf;
const Gtk = imports.gi.Gtk;
const Config = imports.config.index;
const paths = Config.Paths;

const PREF_CSS = [
    ".pref-title { font-size: 15px; font-weight: 700; }",
    ".pref-subtitle { font-size: 11px; }",
    ".pref-card { background-color: @theme_base_color; border: 1px solid alpha(@borders, 0.85); border-radius: 10px; }",
    ".pref-row { padding: 9px 14px; }",
    ".pref-row > label { font-weight: 700; }",
    ".linked > button { background-image: none; padding: 5px 14px; font-weight: 500; }",
    ".linked > button:checked { background-image: none; background-color: @theme_selected_bg_color; color: @theme_selected_fg_color; border-color: @theme_selected_bg_color; }",
    "window.csd, window.csd > decoration, window.csd > decoration-overlay { border-radius: 8px; }",
    "window.csd.background { border-top-left-radius: 0; border-top-right-radius: 0; border-bottom-left-radius: 8px; border-bottom-right-radius: 8px; }"
].join("\n");

function resolveAsset(relPkg, relLocal) {
    let pkgPath = paths.get_pkgdatadir() + "/" + relPkg;
    if (Gio.File.new_for_path(pkgPath).query_exists(null)) return pkgPath;
    return relLocal;
}

function applyThemeCss() {
    let provider = new Gtk.CssProvider();
    provider.load_from_data(PREF_CSS);
    let screen = Gdk.Screen.get_default();
    if (screen) {
        Gtk.StyleContext.add_provider_for_screen(screen, provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
    }
}

function collectObjects(builder, ids) {
    let out = {};
    for (let i = 0; i < ids.length; i++) {
        out[ids[i]] = builder.get_object(ids[i]);
    }
    return out;
}

function bindRadioPair(setting, key, isInt, btnA, valA, btnB, valB, onChange) {
    let read = function() {
        return isInt ? setting.get_int(key) : setting.get_string(key);
    };
    let write = function(val) {
        if (isInt) setting.set_int(key, val);
        else setting.set_string(key, val);
    };
    let sync = function() {
        let cur = read();
        if (cur === valB) btnB.set_active(true);
        else btnA.set_active(true);
        if (onChange) onChange(cur);
    };

    sync();
    btnA.connect("toggled", function() { if (btnA.get_active() && read() !== valA) write(valA); });
    btnB.connect("toggled", function() { if (btnB.get_active() && read() !== valB) write(valB); });
    setting.connect("changed::" + key, sync);
}

function buildPrefWindow(app) {
    applyThemeCss();

    let builder = new Gtk.Builder();
    builder.add_from_file(resolveAsset("src/ui/avropref.ui", "./src/ui/avropref.ui"));

    let ui = collectObjects(builder, [
        "window1", "img_logo", "switch_preview", "switch_newline", "switch_dict",
        "lutable_size", "scale1", "btn_orient_h", "btn_orient_v", "box_orient",
        "switch_voice", "btn_mode_system", "btn_mode_remote", "box_voice_mode",
        "btn_lang_en", "btn_lang_bn", "box_voice_lang", "stack_voice_mode",
        "switch_voice_nr", "adj_voice_nr_level", "spin_voice_nr_level",
        "entry_voice_url", "entry_voice_key", "entry_voice_model"
    ]);

    if (app) {
        ui.window1.set_application(app);
    }

    try {
        let iconPath = resolveAsset("avro-bangla.png", "./src/ui/assets/avro-bangla.png");
        let pix = GdkPixbuf.Pixbuf.new_from_file_at_scale(iconPath, 36, 36, true);
        ui.img_logo.set_from_pixbuf(pix);
        ui.window1.set_icon_from_file(iconPath);
    } catch (e) {}

    let setting = Gio.Settings.new(Config.Settings.SCHEMA_ID);
    let bindings = [
        ["switch-preview", ui.switch_preview, "active"],
        ["switch-dict", ui.switch_dict, "active"],
        ["switch-newline", ui.switch_newline, "active"],
        ["lutable-size", ui.lutable_size, "value"],
        ["voice-enabled", ui.switch_voice, "active"],
        ["voice-noise-reduction", ui.switch_voice_nr, "active"],
        ["voice-noise-level", ui.adj_voice_nr_level, "value"],
        ["voice-server-url", ui.entry_voice_url, "text"],
        ["voice-api-key", ui.entry_voice_key, "text"],
        ["voice-model", ui.entry_voice_model, "text"]
    ];
    for (let i = 0; i < bindings.length; i++) {
        setting.bind(bindings[i][0], bindings[i][1], bindings[i][2], Gio.SettingsBindFlags.DEFAULT);
    }

    let syncTypingState = function() {
        let previewOn = ui.switch_preview.get_active();
        if (!previewOn) {
            ui.switch_newline.set_active(false);
            ui.switch_dict.set_active(false);
        }
        ui.switch_dict.sensitive = previewOn;
        ui.switch_newline.sensitive = previewOn;
        ui.scale1.sensitive = previewOn;
        ui.box_orient.sensitive = previewOn;
    };

    let syncVoiceState = function() {
        let voiceOn = ui.switch_voice.get_active();
        let mode = setting.get_string("voice-mode") === "remote" ? "remote" : "system";
        let nrOn = ui.switch_voice_nr.get_active();

        ui.box_voice_mode.sensitive = voiceOn;
        ui.box_voice_lang.sensitive = voiceOn;
        ui.stack_voice_mode.set_visible_child_name(mode);
        ui.stack_voice_mode.sensitive = voiceOn;
        ui.spin_voice_nr_level.sensitive = voiceOn && nrOn;
        if (ui.window1.get_visible()) {
            ui.window1.resize(1, 1);
        }
    };

    bindRadioPair(setting, "cboxorient", true, ui.btn_orient_h, 0, ui.btn_orient_v, 1);
    bindRadioPair(setting, "voice-mode", false, ui.btn_mode_system, "system", ui.btn_mode_remote, "remote", syncVoiceState);
    bindRadioPair(setting, "voice-language", false, ui.btn_lang_en, "en", ui.btn_lang_bn, "bn");

    ui.entry_voice_key.connect("icon-press", function(entry) {
        let visible = !entry.get_visibility();
        entry.set_visibility(visible);
        entry.set_icon_from_icon_name(
            Gtk.EntryIconPosition.SECONDARY,
            visible ? "view-conceal-symbolic" : "view-reveal-symbolic"
        );
    });

    ui.switch_preview.connect("notify::active", syncTypingState);
    ui.switch_dict.connect("notify::active", syncTypingState);
    ui.switch_newline.connect("notify::active", syncTypingState);
    ui.switch_voice.connect("notify::active", syncVoiceState);
    ui.switch_voice_nr.connect("notify::active", syncVoiceState);

    syncTypingState();
    syncVoiceState();

    ui.window1.set_position(Gtk.WindowPosition.CENTER);
    return ui.window1;
}

function runpref() {
    let app = new Gtk.Application({
        application_id: "com.omicronlab.avro.preferences",
        flags: Gio.ApplicationFlags.FLAGS_NONE
    });
    let activeWin = null;
    app.connect("activate", function() {
        if (!activeWin) {
            activeWin = buildPrefWindow(app);
            activeWin.connect("destroy", function() { activeWin = null; });
        }
        activeWin.show_all();
        activeWin.present();
    });
    app.run([]);
}

if (ARGV[0] == '--standalone') {
    runpref();
}
