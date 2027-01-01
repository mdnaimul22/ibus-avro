use std::borrow::Cow;
use std::env;
use std::f32::consts::PI;
use std::fs::File;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};

const N_FFT: usize = 512;
const HOP: usize = 128;
const BINS: usize = N_FFT / 2 + 1;

struct NoiseReducer {
    window: [f32; N_FFT],
    twiddles: Vec<(f32, f32)>,
}

impl NoiseReducer {
    fn new() -> Self {
        let mut window = [0.0f32; N_FFT];
        for (i, slot) in window.iter_mut().enumerate() {
            *slot = (0.5 * (1.0 - (2.0 * PI * (i as f32) / (N_FFT as f32)).cos())).sqrt();
        }
        let mut twiddles = Vec::with_capacity(N_FFT - 1);
        let mut half = 1usize;
        while half < N_FFT {
            let len = half << 1;
            let base = -2.0 * PI / (len as f32);
            for k in 0..half {
                let (sin_v, cos_v) = (base * (k as f32)).sin_cos();
                twiddles.push((cos_v, sin_v));
            }
            half = len;
        }
        Self { window, twiddles }
    }

    fn fft(&self, re: &mut [f32], im: &mut [f32], inverse: bool) {
        let mut j = 0usize;
        for i in 1..N_FFT {
            let mut bit = N_FFT >> 1;
            while j & bit != 0 {
                j ^= bit;
                bit >>= 1;
            }
            j ^= bit;
            if i < j {
                re.swap(i, j);
                im.swap(i, j);
            }
        }

        let inv_sign = if inverse { -1.0f32 } else { 1.0f32 };
        let mut tw_off = 0usize;
        let mut half = 1usize;
        while half < N_FFT {
            let len = half << 1;
            for start in (0..N_FFT).step_by(len) {
                for k in 0..half {
                    let (wr, wi_raw) = self.twiddles[tw_off + k];
                    let wi = wi_raw * inv_sign;
                    let even = start + k;
                    let odd = even + half;
                    let tr = wr * re[odd] - wi * im[odd];
                    let ti = wr * im[odd] + wi * re[odd];
                    re[odd] = re[even] - tr;
                    im[odd] = im[even] - ti;
                    re[even] += tr;
                    im[even] += ti;
                }
            }
            tw_off += half;
            half = len;
        }

        if inverse {
            let inv_n = 1.0 / (N_FFT as f32);
            for i in 0..N_FFT {
                re[i] *= inv_n;
                im[i] *= inv_n;
            }
        }
    }

    fn reduce<'a>(&self, audio: &'a [f32], level_pct: u32) -> Cow<'a, [f32]> {
        if level_pct == 0 || audio.len() < N_FFT {
            return Cow::Borrowed(audio);
        }

        let prop_decrease = (level_pct.min(100) as f32) / 100.0;
        let pad_len = N_FFT / 2 + audio.len() + N_FFT;
        let num_frames = (pad_len - N_FFT) / HOP + 1;
        if num_frames < 4 {
            return Cow::Borrowed(audio);
        }

        let mut padded = vec![0.0f32; pad_len];
        padded[N_FFT / 2..N_FFT / 2 + audio.len()].copy_from_slice(audio);

        let mut frames_re = vec![0.0f32; num_frames * N_FFT];
        let mut frames_im = vec![0.0f32; num_frames * N_FFT];
        let mut mags = vec![0.0f32; num_frames * BINS];
        let mut frame_energies = Vec::with_capacity(num_frames);

        for f in 0..num_frames {
            let off = f * HOP;
            let f_off = f * N_FFT;
            let re = &mut frames_re[f_off..f_off + N_FFT];
            let im = &mut frames_im[f_off..f_off + N_FFT];
            let mut energy = 0.0f32;
            for i in 0..N_FFT {
                let s = padded[off + i];
                energy += s * s;
                re[i] = s * self.window[i];
            }
            frame_energies.push((energy, f));
            self.fft(re, im, false);
            let m_off = f * BINS;
            for b in 0..BINS {
                mags[m_off + b] = (re[b] * re[b] + im[b] * im[b]).sqrt();
            }
        }

        let quiet_count = (num_frames / 4).max(4).min(num_frames);
        frame_energies.select_nth_unstable_by(quiet_count - 1, |a, b| a.0.total_cmp(&b.0));
        let quiet_frames = &frame_energies[..quiet_count];

        let mut thresh = [0.0f32; BINS];
        let inv_q = 1.0 / (quiet_count as f32);
        for b in 0..BINS {
            let mut sum = 0.0f32;
            for &(_, f) in quiet_frames {
                sum += mags[f * BINS + b];
            }
            let mean = sum * inv_q;
            let mut var = 0.0f32;
            for &(_, f) in quiet_frames {
                let diff = mags[f * BINS + b] - mean;
                var += diff * diff;
            }
            thresh[b] = (mean + 1.5 * (var * inv_q).sqrt()).max(1e-12);
        }

        let mut raw_mask = vec![0.0f32; num_frames * BINS];
        for f in 0..num_frames {
            let row = f * BINS;
            for b in 0..BINS {
                let m = mags[row + b];
                let t = thresh[b];
                raw_mask[row + b] = if m > t { ((m - t) / m).clamp(0.0, 1.0) } else { 0.0 };
            }
        }

        let mut out_padded = vec![0.0f32; pad_len];
        let mut norm = vec![0.0f32; pad_len];

        for f in 0..num_frames {
            let f_lo = f.saturating_sub(1);
            let f_hi = (f + 1).min(num_frames - 1);
            let f_off = f * N_FFT;
            let re = &mut frames_re[f_off..f_off + N_FFT];
            let im = &mut frames_im[f_off..f_off + N_FFT];

            for b in 0..BINS {
                let b_lo = b.saturating_sub(1);
                let b_hi = (b + 1).min(BINS - 1);
                let mut sum = 0.0f32;
                let mut cnt = 0.0f32;
                for ff in f_lo..=f_hi {
                    let row = ff * BINS;
                    for bb in b_lo..=b_hi {
                        sum += raw_mask[row + bb];
                        cnt += 1.0;
                    }
                }
                let gain = 1.0 - prop_decrease * (1.0 - (sum / cnt));
                re[b] *= gain;
                im[b] *= gain;
                if b > 0 && b < N_FFT / 2 {
                    let sym = N_FFT - b;
                    re[sym] *= gain;
                    im[sym] *= gain;
                }
            }

            self.fft(re, im, true);
            let off = f * HOP;
            for i in 0..N_FFT {
                let w = self.window[i];
                out_padded[off + i] += re[i] * w;
                norm[off + i] += w * w;
            }
        }

        let trim_start = N_FFT / 2;
        let mut clean = Vec::with_capacity(audio.len());
        for i in 0..audio.len() {
            let idx = trim_start + i;
            let denom = norm[idx];
            let sample = if denom > 1e-6 { out_padded[idx] / denom } else { audio[i] };
            clean.push(sample.clamp(-1.0, 1.0));
        }
        Cow::Owned(clean)
    }
}

fn read_wav_mono_16k(path: &Path) -> Result<Vec<f32>, String> {
    let mut file = File::open(path).map_err(|e| format!("open wav: {e}"))?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).map_err(|e| format!("read wav: {e}"))?;
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("invalid WAV header".to_string());
    }

    let mut pos = 12usize;
    let mut sample_rate = 0u32;
    let mut channels = 0u16;
    let mut bits_per_sample = 0u16;
    let mut pcm_range: Option<(usize, usize)> = None;

    while pos + 8 <= bytes.len() {
        let id = &bytes[pos..pos + 4];
        let size = u32::from_le_bytes(bytes[pos + 4..pos + 8].try_into().unwrap()) as usize;
        let data_start = pos + 8;
        let data_end = data_start.saturating_add(size).min(bytes.len());

        if id == b"fmt " && size >= 16 && data_start + 16 <= bytes.len() {
            channels = u16::from_le_bytes(bytes[data_start + 2..data_start + 4].try_into().unwrap());
            sample_rate = u32::from_le_bytes(bytes[data_start + 4..data_start + 8].try_into().unwrap());
            bits_per_sample = u16::from_le_bytes(bytes[data_start + 14..data_start + 16].try_into().unwrap());
        } else if id == b"data" {
            pcm_range = Some((data_start, data_end));
            break;
        }
        pos = data_start + size + (size & 1);
    }

    let (start, end) = pcm_range.ok_or_else(|| "missing WAV data chunk".to_string())?;
    if sample_rate != 16_000 || channels != 1 || bits_per_sample != 16 {
        return Err(format!("unsupported WAV format: {sample_rate}Hz ch={channels} bits={bits_per_sample}"));
    }

    let raw = &bytes[start..end];
    let mut samples = Vec::with_capacity(raw.len() / 2);
    for chunk in raw.chunks_exact(2) {
        samples.push(f32::from(i16::from_le_bytes([chunk[0], chunk[1]])) / 32768.0);
    }
    Ok(samples)
}

fn json_escape(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 2);
    out.push('"');
    for ch in input.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn model_filename(lang: &str) -> Result<&'static str, String> {
    match lang.trim().to_ascii_lowercase().as_str() {
        "bn" => Ok("bn.tzf"),
        "en" => Ok("en-ru-uk.tzf"),
        other => Err(format!("unsupported language: {other}")),
    }
}

struct WorkerState {
    models_dir: PathBuf,
    loaded_lang: String,
    models: Option<tinyasr::Models>,
    reducer: NoiseReducer,
}

impl WorkerState {
    fn new(models_dir: PathBuf) -> Self {
        Self { models_dir, loaded_lang: String::new(), models: None, reducer: NoiseReducer::new() }
    }

    fn ensure_loaded(&mut self, lang: &str) -> Result<&tinyasr::Models, String> {
        let normalized = lang.trim().to_ascii_lowercase();
        if self.models.is_some() && self.loaded_lang == normalized {
            return Ok(self.models.as_ref().unwrap());
        }

        let asr_path = self.models_dir.join(model_filename(&normalized)?);
        let vad_path = self.models_dir.join("silero_vad.onnx");
        if !asr_path.exists() {
            return Err(format!("missing model file: {}", asr_path.display()));
        }
        if !vad_path.exists() {
            return Err(format!("missing VAD file: {}", vad_path.display()));
        }

        self.models = None;
        let mut loaded = tinyasr::Models::load_file(&asr_path, &vad_path).map_err(|e| e.to_string())?;
        let threads = std::thread::available_parallelism().map(|n| n.get().min(4)).unwrap_or(2);
        loaded.set_threads(threads);
        self.loaded_lang = normalized;
        self.models = Some(loaded);
        Ok(self.models.as_ref().unwrap())
    }

    fn transcribe_wav(&mut self, lang: &str, nr_pct: u32, wav_path: &Path) -> Result<String, String> {
        let raw_pcm = read_wav_mono_16k(wav_path)?;
        if raw_pcm.is_empty() {
            return Ok(String::new());
        }
        let pcm = self.reducer.reduce(&raw_pcm, nr_pct);
        let normalized = lang.trim().to_ascii_lowercase();
        let models = self.ensure_loaded(&normalized)?;
        let mut job = tinyasr::Transcription::new(models, &normalized, tinyasr::DEFAULT_BEAM)?;
        job.push(pcm.as_ref());
        job.finish();

        let mut text = String::new();
        for piece in job {
            for word in piece {
                if !word.join && !text.is_empty() && !text.ends_with('\n') {
                    text.push(' ');
                }
                text.push_str(&word.text);
            }
        }
        Ok(text.trim().to_string())
    }
}

fn format_response(res: Result<String, String>) -> String {
    match res {
        Ok(text) => format!("{{\"ok\":true,\"text\":{}}}", json_escape(&text)),
        Err(err) => format!("{{\"ok\":false,\"error\":{}}}", json_escape(&err)),
    }
}

fn parse_args() -> Result<(bool, PathBuf, String, u32, Option<PathBuf>), String> {
    let mut args = env::args().skip(1);
    let mut serve = false;
    let mut models_dir = PathBuf::from("/usr/share/ibus-avro/models");
    let mut lang = String::from("bn");
    let mut nr_pct = 0u32;
    let mut wav: Option<PathBuf> = None;

    while let Some(flag) = args.next() {
        match flag.as_str() {
            "--serve" => serve = true,
            "--models-dir" => models_dir = PathBuf::from(args.next().ok_or("missing --models-dir value")?),
            "--lang" => lang = args.next().ok_or("missing --lang value")?,
            "--nr" => nr_pct = args.next().ok_or("missing --nr value")?.trim().parse::<u32>().unwrap_or(0).min(100),
            "--wav" => wav = Some(PathBuf::from(args.next().ok_or("missing --wav value")?)),
            other => return Err(format!("unknown argument: {other}")),
        }
    }
    Ok((serve, models_dir, lang, nr_pct, wav))
}

fn handle_request_line(state: &mut WorkerState, line: &str) -> String {
    let mut split = line.splitn(3, '\t');
    let Some(req_lang) = split.next() else {
        return format_response(Err("expected <lang>\\t<nr_pct>\\t<wav_path>".to_string()));
    };
    let Some(second) = split.next() else {
        return format_response(Err("expected <lang>\\t<nr_pct>\\t<wav_path>".to_string()));
    };
    if let Some(req_wav) = split.next() {
        let pct = second.trim().parse::<u32>().unwrap_or(0).min(100);
        format_response(state.transcribe_wav(req_lang, pct, Path::new(req_wav)))
    } else {
        format_response(state.transcribe_wav(req_lang, 0, Path::new(second)))
    }
}

fn main() {
    let (serve, models_dir, lang, nr_pct, wav) = match parse_args() {
        Ok(parsed) => parsed,
        Err(e) => {
            println!("{}", format_response(Err(e)));
            std::process::exit(1);
        }
    };

    let mut state = WorkerState::new(models_dir);
    if !serve {
        let Some(wav_path) = wav else {
            println!("{}", format_response(Err("missing --wav path".to_string())));
            std::process::exit(1);
        };
        println!("{}", format_response(state.transcribe_wav(&lang, nr_pct, &wav_path)));
        return;
    }

    let _ = state.ensure_loaded(&lang);
    let stdin = io::stdin();
    let mut stdout = io::stdout();
    for line_res in BufReader::new(stdin.lock()).lines() {
        let Ok(line) = line_res else { break };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let response = handle_request_line(&mut state, trimmed);
        if writeln!(stdout, "{response}").is_err() || stdout.flush().is_err() {
            break;
        }
    }
}
