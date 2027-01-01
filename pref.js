imports.gi.versions.Gtk = '3.0';
imports.searchPath.unshift('/usr/share/ibus-avro/src');
imports.searchPath.unshift('./src');
const Gio = imports.gi.Gio;
const Gtk = imports.gi.Gtk;
const GLib = imports.gi.GLib;
const Config = imports.config.index;
const paths = Config.Paths;

var prefwindow, switch_preview, switch_newline, switch_dict, lutable_size, cboxorient, scale1;
var switch_voice, cbox_voice_mode, cbox_voice_lang;
var label_voice_nr, switch_voice_nr, label_voice_nr_level, adj_voice_nr_level, spin_voice_nr_level;
var label_voice_url, entry_voice_url, label_voice_key, entry_voice_key, label_voice_model, entry_voice_model;

function runpref() {

    Gtk.init(null);
    let builder = new Gtk.Builder();
    let ui_file = paths.get_pkgdatadir() + "/src/ui/avropref.ui";
    let file = Gio.File.new_for_path(ui_file);
    if (!file.query_exists(null)) {
        ui_file = "./src/ui/avropref.ui";
    }
    builder.add_from_file(ui_file);

    prefwindow = builder.get_object("window1");
    switch_preview = builder.get_object("switch_preview");
    switch_newline = builder.get_object("switch_newline");
    switch_dict = builder.get_object("switch_dict");
    lutable_size = builder.get_object("lutable_size"); 
    scale1 = builder.get_object("scale1"); 
    cboxorient = builder.get_object("cboxorient");
    switch_voice = builder.get_object("switch_voice");
    cbox_voice_mode = builder.get_object("cbox_voice_mode");
    cbox_voice_lang = builder.get_object("cbox_voice_lang");
    label_voice_nr = builder.get_object("label_voice_nr");
    switch_voice_nr = builder.get_object("switch_voice_nr");
    label_voice_nr_level = builder.get_object("label_voice_nr_level");
    adj_voice_nr_level = builder.get_object("adj_voice_nr_level");
    spin_voice_nr_level = builder.get_object("spin_voice_nr_level");
    label_voice_url = builder.get_object("label_voice_url");
    entry_voice_url = builder.get_object("entry_voice_url");
    label_voice_key = builder.get_object("label_voice_key");
    entry_voice_key = builder.get_object("entry_voice_key");
    label_voice_model = builder.get_object("label_voice_model");
    entry_voice_model = builder.get_object("entry_voice_model");
    
    switch_preview.connect("notify::active", validate);
    switch_newline.connect("notify::active", validate);
    switch_dict.connect("notify::active", validate);
    switch_voice.connect("notify::active", validateVoice);
    cbox_voice_mode.connect("changed", validateVoice);
    switch_voice_nr.connect("notify::active", validateVoice);

    let setting = Gio.Settings.new(Config.Settings.SCHEMA_ID);
    setting.bind("switch-preview", switch_preview, "active", Gio.SettingsBindFlags.DEFAULT);
    setting.bind("switch-dict", switch_dict, "active", Gio.SettingsBindFlags.DEFAULT);
    setting.bind("switch-newline", switch_newline, "active", Gio.SettingsBindFlags.DEFAULT);
    setting.bind("lutable-size", lutable_size, "value", Gio.SettingsBindFlags.DEFAULT);
    setting.bind("cboxorient", cboxorient, "active", Gio.SettingsBindFlags.DEFAULT);
    setting.bind("voice-enabled", switch_voice, "active", Gio.SettingsBindFlags.DEFAULT);
    setting.bind("voice-mode", cbox_voice_mode, "active-id", Gio.SettingsBindFlags.DEFAULT);
    setting.bind("voice-language", cbox_voice_lang, "active-id", Gio.SettingsBindFlags.DEFAULT);
    setting.bind("voice-noise-reduction", switch_voice_nr, "active", Gio.SettingsBindFlags.DEFAULT);
    setting.bind("voice-noise-level", adj_voice_nr_level, "value", Gio.SettingsBindFlags.DEFAULT);
    setting.bind("voice-server-url", entry_voice_url, "text", Gio.SettingsBindFlags.DEFAULT);
    setting.bind("voice-api-key", entry_voice_key, "text", Gio.SettingsBindFlags.DEFAULT);
    setting.bind("voice-model", entry_voice_model, "text", Gio.SettingsBindFlags.DEFAULT);

    prefwindow.connect("destroy", function() { Gtk.main_quit(); });
    prefwindow.show_all();

    validate();
    validateVoice();

    Gtk.main();
}

function validateVoice() {
    let voiceActive = switch_voice.get_active();
    let mode = cbox_voice_mode.get_active_id() || Config.Settings.VOICE_MODE;
    let isSystem = mode === "system";
    let isRemote = mode === "remote";
    let nrActive = switch_voice_nr.get_active();

    cbox_voice_mode.sensitive = voiceActive;
    cbox_voice_lang.sensitive = voiceActive;

    label_voice_nr.visible = isSystem;
    switch_voice_nr.visible = isSystem;
    label_voice_nr_level.visible = isSystem;
    spin_voice_nr_level.visible = isSystem;
    switch_voice_nr.sensitive = voiceActive && isSystem;
    spin_voice_nr_level.sensitive = voiceActive && isSystem && nrActive;

    label_voice_url.visible = isRemote;
    entry_voice_url.visible = isRemote;
    label_voice_key.visible = isRemote;
    entry_voice_key.visible = isRemote;
    label_voice_model.visible = isRemote;
    entry_voice_model.visible = isRemote;
    entry_voice_url.sensitive = voiceActive && isRemote;
    entry_voice_key.sensitive = voiceActive && isRemote;
    entry_voice_model.sensitive = voiceActive && isRemote;

    prefwindow.resize(1, 1);
}

function validate(){
    if (!switch_preview.get_active()){
        switch_newline.set_active(false);
        switch_dict.set_active(false);

        switch_dict.sensitive = false;
        switch_newline.sensitive = false;
        scale1.sensitive = false;
        cboxorient.sensitive = false;
    } else {
        switch_dict.sensitive = true;
        switch_newline.sensitive = true;
        scale1.sensitive = true;
        cboxorient.sensitive = true;
    }
}

if(ARGV[0] == '--standalone'){
    runpref();
}
