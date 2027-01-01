#!/usr/bin/env gjs

/*
    =============================================================================
    *****************************************************************************
    This Source Code Form is subject to the terms of the Mozilla Public
    License, v. 2.0. If a copy of the MPL was not distributed with this
    file, You can obtain one at https://mozilla.org/MPL/2.0/.

    Software distributed under the License is distributed on an "AS IS"
    basis, WITHOUT WARRANTY OF ANY KIND, either express or implied. See the
    License for the specific language governing rights and limitations
    under the License.

    The Original Code is ibus-avro

    The Initial Developer of the Original Code is
    Sarim Khan <sarim2005@gmail.com>

    Copyright (C) Sarim Khan (http://www.sarimkhan.com). All Rights Reserved.


    Contributor(s): Mehdi Hasan Khan <mhasan@omicronlab.com>

    *****************************************************************************
    =============================================================================
*/


const IBus = imports.gi.IBus;
imports.searchPath.unshift('/usr/share/ibus-avro/src');
imports.searchPath.unshift('./src');

const Config = imports.config.index;
const Services = imports.services.index;
const paths = Config.Paths;
const SuggestionEngine = Services.SuggestionEngine;
const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
let GLibUnix = null;
try {
    GLibUnix = imports.gi.GLibUnix;
} catch (e) {
    // optional platform module
}

//check if running from ibus
var exec_by_ibus = (ARGV[0] == '--ibus')

// Let's initialize ibus
IBus.init();

//get the ibus bus
var bus = new IBus.Bus();

if (bus.is_connected()) {
    
    /* =========================================================================== */
    /* =========================================================================== */
    /*                           IBus Engine                                       */
    /* =========================================================================== */
    /* =========================================================================== */
    
    var id = 0;

    function _create_engine_cb(factory, engine_name) {

        id += 1;
        var engine = new IBus.Engine({
            engine_name: engine_name,
            object_path: '/org/freedesktop/IBus/Engine/' + id,
            connection: bus.get_connection()
        });
        print("Created Engine #" + id);

        engine.connect('process-key-event', engine_process_key_event );

        engine.connect('candidate-clicked', engine_candidate_clicked );
        
        engine.connect('focus-out', engine_focus_out );

        engine.connect('focus-in', engine_focus_in );

        engine.connect('property-activate', engine_property_activate );

        engine.lookuptable = IBus.LookupTable.new(16, 0, true, true);        
        resetAll(engine);
        initSetting(engine);
        return engine;
    }
    
    function engine_process_key_event(engine, keyval, keycode, state) {
        if (engine.setting_voice_enabled) {
            var isRelease = (state & IBus.ModifierType.RELEASE_MASK) !== 0;
            if (keyval === IBus.Control_L) {
                if (!isRelease) {
                    engine.ctrl_l_pressed = true;
                    engine.ctrl_l_pressed_time = GLib.get_monotonic_time();
                    engine.ctrl_l_combo = false;
                    return false;
                } else {
                    var wasStandalone = engine.ctrl_l_pressed && !engine.ctrl_l_combo;
                    var elapsed = GLib.get_monotonic_time() - (engine.ctrl_l_pressed_time || 0);
                    engine.ctrl_l_pressed = false;
                    if (wasStandalone && elapsed < 600000) {
                        if (!voiceService.recording && !voiceService.transcribing) {
                            voiceService.startRecording(engine.setting_voice_mode, engine.setting_voice_language);
                            return true;
                        } else if (voiceService.recording) {
                            var nrLevel = engine.setting_voice_noise_reduction ? engine.setting_voice_noise_level : 0;
                            voiceService.stopAndTranscribe(
                                {
                                    mode: engine.setting_voice_mode,
                                    language: engine.setting_voice_language,
                                    noiseLevel: nrLevel,
                                    serverUrl: engine.setting_voice_server_url,
                                    apiKey: engine.setting_voice_api_key,
                                    model: engine.setting_voice_model
                                },
                                function(transcribedText) {
                                    engine.commit_text(IBus.Text.new_from_string(transcribedText));
                                },
                                function(err) {}
                            );
                            return true;
                        }
                    }
                    return false;
                }
            } else if (engine.ctrl_l_pressed) {
                engine.ctrl_l_combo = true;
            }

            if (voiceService.recording || voiceService.transcribing) {
                if (keyval === IBus.Escape) {
                    voiceService.cancel();
                    return true;
                }
            }
        }

        //sanitize state, main reason is to weed out xorg masks
        state = state & IBus.ModifierType.MODIFIER_MASK;

        //ignore release event
        if (!(state == 0 || state == 1 || state == 16 || state == 17)) {
            return false;
        }

        // capture the shift key
        if (keycode == 42) {
            return true;
        }

        // process letter key events
        if ((keyval >= 33 && keyval <= 126) ||
            (keyval >= IBus.KP_0 && keyval <= IBus.KP_9) ||
             keyval == IBus.KP_Add ||
             keyval == IBus.KP_Decimal ||
             keyval == IBus.KP_Divide ||
             keyval == IBus.KP_Multiply ||
             keyval == IBus.KP_Divide ||
             keyval == IBus.KP_Subtract) {
            
            engine.buffertext += IBus.keyval_to_unicode(keyval);
            updateCurrentSuggestions(engine);
            return true;
            
        } else if (keyval == IBus.Return || keyval == IBus.space || keyval == IBus.Tab) {
            if (engine.buffertext.length > 0){
                if ((keyval == IBus.Return) && engine.setting_switch_newline && engine.setting_switch_preview && (engine.buffertext.length > 0)){
                    commitCandidate(engine);
                    return true;
                } else {
                    commitCandidate(engine);
                }
            }

        } else if (keyval == IBus.BackSpace) {
            if (engine.buffertext.length > 0) {
                engine.buffertext = engine.buffertext.substr(0, engine.buffertext.length - 1);
                updateCurrentSuggestions(engine);
                
                if (engine.buffertext.length <= 0) {
                    resetAll(engine);                  
                }
                return true;
            } 
        } else if (keyval == IBus.Left || keyval == IBus.KP_Left || keyval == IBus.Right || keyval == IBus.KP_Right) {
            if (engine.currentSuggestions.length <= 0 || engine.lookuptable.get_orientation() == 1){                    
                commitCandidate(engine);
            } else {
                if (keyval == IBus.Left || keyval == IBus.KP_Left) {
                    decSelection(engine);
                }
                else if (keyval == IBus.Right || keyval == IBus.KP_Right) {
                    incSelection(engine);
                }
                
                return true;
            }
            
        } else if (keyval == IBus.Up || keyval == IBus.KP_Up || keyval == IBus.Down || keyval == IBus.KP_Down) {
            //print (engine.lookuptable.get_orientation());
            if (engine.currentSuggestions.length <= 0 || engine.lookuptable.get_orientation() == 0){                    
                commitCandidate(engine);
            } else {
                if (keyval == IBus.Up) {
                    decSelection(engine);
                }
                else if (keyval == IBus.Down) {
                    incSelection(engine);
                }
                
                return true;
            }
       
        } else if (keyval == IBus.Control_L || 
                   keyval == IBus.Control_R || 
                   keyval == IBus.Insert || 
                   keyval == IBus.KP_Insert || 
                   keyval == IBus.Delete || 
                   keyval == IBus.KP_Delete || 
                   keyval == IBus.Home || 
                   keyval == IBus.KP_Home || 
                   keyval == IBus.Page_Up || 
                   keyval == IBus.KP_Page_Up || 
                   keyval == IBus.Page_Down || 
                   keyval == IBus.KP_Page_Down || 
                   keyval == IBus.End || 
                   keyval == IBus.KP_End || 
                   keyval == IBus.Alt_L || 
                   keyval == IBus.Alt_R || 
                   keyval == IBus.Super_L || 
                   keyval == IBus.Super_R || 
                   keyval == IBus.Return || 
                   keyval == IBus.space || 
                   keyval == IBus.Tab || 
                   keyval == IBus.KP_Enter) {
                
                commitCandidate(engine);
        }
        return false;
    }

    function engine_candidate_clicked(engine,index,button,state) {
        if (engine.buffertext.length > 0) {
            engine.currentSelection = index;
            preeditCandidate(engine);
            suggestionBuilder.updateCandidateSelection(engine.buffertext, engine.currentSuggestions[engine.currentSelection]);
        }
    }

    function engine_focus_out(engine) {
        if (voiceService && voiceService.recording) {
            voiceService.cancel();
        }
        if (engine.buffertext.length > 0) {
            commitCandidate(engine);
        }
        suggestionBuilder.flushSync();
    }

    var proplist = new IBus.PropList();
    var propp = IBus.Property.new(
        'setup',
        IBus.PropType.NORMAL,
        IBus.Text.new_from_string("Preferences - Avro"),
        'gtk-preferences',
        IBus.Text.new_from_string("Configure Avro"),
        true,
        true,
        IBus.PropState.UNCHECKED,
        null
    );

    proplist.append(propp);

    function engine_focus_in(engine) {    
        engine.register_properties(proplist);
    }

    function engine_property_activate(engine) {    
        runPreferences();
    }

    /* =========================================================================== */
    /* =========================================================================== */
    /*                  Engine Utility Functions                                   */
    /* =========================================================================== */
    /* =========================================================================== */
    
    var suggestionBuilder = new SuggestionEngine();
    var voiceService = new Services.VoiceService();
    
    function initSetting(engine){
        engine.setting = Gio.Settings.new(Config.Settings.SCHEMA_ID);
    
        //set up a asynchronous callback for instant change later
        engine.setting.connect('changed', 
            function(){
                readSetting(engine);
        });
    
        //read manually first time
        readSetting(engine);
    }
    
    
    function readSetting(engine){
        engine.setting_switch_preview = engine.setting.get_boolean('switch-preview');
        engine.setting_switch_dict = engine.setting.get_boolean('switch-dict');
        engine.setting_switch_newline = engine.setting.get_boolean('switch-newline');
        engine.lookuptable.set_orientation(engine.setting.get_int('cboxorient'));
        engine.setting_lutable_size = engine.setting.get_int('lutable-size');
        engine.lookuptable.set_page_size(engine.setting_lutable_size);
        
        if (!engine.setting_switch_preview){
            engine.setting_switch_dict = false;
            engine.setting_switch_newline = false;
        }
        
        var dictPref =  suggestionBuilder.getPref();
        dictPref.dictEnable = engine.setting_switch_dict;
        suggestionBuilder.setPref(dictPref);

        engine.setting_voice_enabled = engine.setting.get_boolean("voice-enabled");
        engine.setting_voice_mode = engine.setting.get_string("voice-mode");
        engine.setting_voice_language = engine.setting.get_string("voice-language");
        engine.setting_voice_noise_reduction = engine.setting.get_boolean("voice-noise-reduction");
        engine.setting_voice_noise_level = engine.setting.get_int("voice-noise-level");
        engine.setting_voice_server_url = engine.setting.get_string("voice-server-url");
        engine.setting_voice_api_key = engine.setting.get_string("voice-api-key");
        engine.setting_voice_model = engine.setting.get_string("voice-model");
        if ((!engine.setting_voice_enabled || engine.setting_voice_mode !== "system") && voiceService) {
            voiceService.shutdown();
        }
    }
    
    
    function resetAll(engine){
        engine.currentSuggestions = [];
        engine.currentSelection = 0;
        
        engine.buffertext = "";
        engine.lookuptable.clear();
        engine.hide_preedit_text();
        engine.hide_auxiliary_text();
        engine.hide_lookup_table();
    }
    
    
    function updateCurrentSuggestions(engine){
        var suggestion = suggestionBuilder.suggest(engine.buffertext);
        var allWords = suggestion['words'] || [];
        var selIdx = suggestion['prevSelection'] || 0;

        if (selIdx > 0 && selIdx < allWords.length && selIdx >= engine.setting_lutable_size) {
            var preferred = allWords.splice(selIdx, 1)[0];
            allWords.unshift(preferred);
            selIdx = 0;
        }

        engine.currentSuggestions = allWords.slice(0, engine.setting_lutable_size);
        if (engine.currentSuggestions.length === 0) {
            engine.currentSelection = 0;
        } else if (selIdx >= engine.currentSuggestions.length || selIdx < 0) {
            engine.currentSelection = 0;
        } else {
            engine.currentSelection = selIdx;
        }
        
        fillLookupTable (engine);
    }
    
    
    function fillLookupTable (engine){
        
        if (engine.setting_switch_preview){
            var auxiliaryText = IBus.Text.new_from_string(engine.buffertext);
            engine.update_auxiliary_text(auxiliaryText, true);
            
            if (engine.setting_switch_dict){
                engine.lookuptable.clear();

                engine.currentSuggestions.forEach(function(word){
                    let wtext = IBus.Text.new_from_string(word);
                    let wlabel = IBus.Text.new_from_string('');
                    engine.lookuptable.append_candidate(wtext);
                    engine.lookuptable.append_label(wlabel);
                });   
            }
        }
        
        preeditCandidate(engine);
    }
    
    
    function preeditCandidate(engine){
        if (engine.setting_switch_preview){
            if (engine.setting_switch_dict){
                var numCandidates = engine.lookuptable.get_number_of_candidates();
                if (numCandidates > 0 && engine.currentSelection >= 0 && engine.currentSelection < numCandidates) {
                    engine.lookuptable.set_cursor_pos(engine.currentSelection);
                    engine.update_lookup_table_fast(engine.lookuptable, true);
                }
            }
        }
        
        if (engine.currentSuggestions.length > 0) {
            var safeIdx = (engine.currentSelection >= 0 && engine.currentSelection < engine.currentSuggestions.length) ? engine.currentSelection : 0;
            var candidateStr = engine.currentSuggestions[safeIdx] || "";
            var preeditText = IBus.Text.new_from_string(candidateStr);
            engine.update_preedit_text(preeditText, candidateStr.length, true);
        }
    }
    
    function commitCandidate(engine){
        if (engine.buffertext.length > 0 && engine.currentSuggestions.length > 0){
            var safeIdx = (engine.currentSelection >= 0 && engine.currentSelection < engine.currentSuggestions.length) ? engine.currentSelection : 0;
            var chosenWord = engine.currentSuggestions[safeIdx];
            if (chosenWord) {
                var commitText = IBus.Text.new_from_string(chosenWord);
                engine.commit_text(commitText);
                suggestionBuilder.stringCommitted(engine.buffertext, chosenWord);
            }
        }
        
        resetAll(engine);
    }
    
    function incSelection(engine){
        if (engine.currentSuggestions.length === 0) return;
        var lastIndex = engine.currentSuggestions.length - 1;
        
        if ((engine.currentSelection + 1) > lastIndex){
            engine.currentSelection = 0;
        } else {
            ++engine.currentSelection;
        }
        preeditCandidate(engine);
        
        if (engine.currentSuggestions[engine.currentSelection]) {
            suggestionBuilder.updateCandidateSelection(engine.buffertext, engine.currentSuggestions[engine.currentSelection]);
        }
    }
    
    function decSelection(engine){
        if (engine.currentSuggestions.length === 0) return;
        if ((engine.currentSelection - 1) < 0){
            engine.currentSelection = engine.currentSuggestions.length - 1;
        } else {
            --engine.currentSelection;
        }
        preeditCandidate(engine);
        
        if (engine.currentSuggestions[engine.currentSelection]) {
            suggestionBuilder.updateCandidateSelection(engine.buffertext, engine.currentSuggestions[engine.currentSelection]);
        }
    }
    
    function runPreferences(){
        var prefScript = resolvePrefScript();
        var includeDir = prefScript.substring(0, prefScript.lastIndexOf("/"));
        try {
            var proc = new Gio.Subprocess({
                argv: ["/usr/bin/env", "gjs", "--include-path=" + includeDir, prefScript, "--standalone"],
                flags: Gio.SubprocessFlags.NONE
            });
            proc.init(null);
        } catch (e) {}
    }

    function resolvePrefScript() {
        var installed = paths.get_pkgdatadir() + "/pref.js";
        if (Gio.File.new_for_path(installed).query_exists(null)) return installed;
        return "./pref.js";
    }
    /* =========================================================================== */
    /* =========================================================================== */
    /*                           IBus Factory                                      */
    /* =========================================================================== */
    /* =========================================================================== */

    var factory = IBus.Factory.new(bus.get_connection());
    factory.connect('create-engine', _create_engine_cb);

    var component = new IBus.Component({
        name: "org.freedesktop.IBus.Avro",
        description: "Avro Phonetic",
        version: "1.1",
        license: "MPL 1.1",
        author: "Sarim Khan <sarim2005@gmail.com>",
        homepage: "https://github.com/sarim/ibus-avro",
        command_line: paths.get_libexecdir() + "/main-gjs.js",
        textdomain: "avro-phonetic"
    });

    var avroenginedesc = new IBus.EngineDesc({
        name: "avro-phonetic",
        longname: "Avro Phonetic",
        description: "Avro Phonetic Engine",
        language: "bn",
        license: "MPL 1.1",
        author: "Sarim Khan <sarim2005@gmail.com>",
        icon: paths.get_pkgdatadir() + "/avro-bangla.png",
        layout: "bn",
        setup: "/usr/bin/env gjs --include-path=" + paths.get_pkgdatadir() + " " + paths.get_pkgdatadir() + "/pref.js --standalone"
    });

    component.add_engine(avroenginedesc);
    
    if (exec_by_ibus) {
        bus.request_name("org.freedesktop.IBus.Avro", 0);
    } else {
        bus.register_component(component);
    }
    function onShutdown() {
        try {
            if (voiceService) voiceService.shutdown();
            suggestionBuilder.flushSync();
        } catch (e) {
            // ignore/log error
        }
        IBus.main_quit();
        return GLib.SOURCE_REMOVE;
    }

    var signalHelper = (GLibUnix && GLibUnix.signal_add_full) ?
        GLibUnix.signal_add_full : GLib.unix_signal_add;

    if (signalHelper) {
        signalHelper(GLib.PRIORITY_HIGH, 15, onShutdown); // SIGTERM
        signalHelper(GLib.PRIORITY_HIGH, 2, onShutdown);  // SIGINT
        signalHelper(GLib.PRIORITY_HIGH, 1, onShutdown);  // SIGHUP
    }

    bus.connect('disconnected', function () {
        onShutdown();
    });

    IBus.main();
}
else
    print("Exiting because IBus Bus not found, maybe the daemon is not running ?");
