# Atmos Spatial Audio Tester (7.1.4 Windows Desktop App)

Professional Windows 10/11 desktop calibration and spatial audio verification tool for **7.1.4 home theater speaker systems** (`6.0 m × 6.0 m × 2.8 m`, listener ear height `1.1 m`).

> **Important Technical Honesty Note:**
> This application generates **discrete 12-channel PCM audio** and feeds either WASAPI or 12 static Windows Spatial Sound bed objects (`FL FR FC LFE BL BR SL SR TFL TFR TBL TBR`). It does **not** directly synthesize a proprietary Dolby Atmos bitstream. When using **Windows Spatial Sound** over HDMI to an AV receiver, **Windows and the Dolby Access app ("Dolby Atmos for home theater") perform the Atmos encoding** so your receiver displays Atmos and activates the 4 overhead height speakers.

---

## Features

### 1. Speaker Identification Test
- **Top-Down 6.0 m × 6.0 m Room Plan** with TV/front wall, listener seat marker (`1.1 m`), faint Dolby/ITU recommended angle arcs, azimuth callouts, and distinct symbols for ear-level (amber), overhead ceiling (ice-blue, 37° elevation), and subwoofer (LFE).
- **Strict Channel Isolation**: Clicking any speaker immediately stops the previous speaker and sends audio only to that channel (all other 11 outputs are digital silence).
- **Test Signals**: Pink Noise, White Noise, Spoken Channel ID + chime, Log Frequency Sweep, Subwoofer Crossover Sweep (20–200 Hz), and 440 Hz Reference Tone.
- **LFE Band-Limiting**: 4th-order (24 dB/oct) low-pass filter strictly below 120 Hz (configurable 80 / 100 / 120 Hz).
- **Calibration Tools**: Per-speaker dB trim (`-12` to `+6 dB`), 180° polarity/phase inversion check (`Ø`), distance & acoustic propagation delay calculator (m / ft / ms), Auto Channel Sequence, and Adjacent Pair A/B checks.

### 2. 3D Spatial Audio Visualizer & Real-Life Cinema/Music Scenes
- **Navigable Three.js 3D Room** with modeled speaker cabinets, visible drivers, ceiling heights angled toward the listening position, X-ray wall transparency toggle, propagation wave rings, and camera presets (`C` reset, `R` rotate 90°, Listener POV, Top View).
- **Real-Time 3D VBAP Engine**: Constant-power Vector Base Amplitude Panning over a 3D triangulation of the 11 pannable speakers (`LFE` driven independently via low-pass bass send). Speaker glow in 3D is driven directly by the real hardware gains.
- **Real-Life Cinema & Music Spatial Scenes** with live procedural DSP synthesis and choreographed 3D trajectories:
  - **Helicopter Flyover** (Cinema Action — rear-left to overhead canopy to front-right)
  - **Thunderstorm & Rain Canopy** (Cinema Ambience — overhead ceiling rain + rolling thunder + LFE)
  - **Supersonic Jet Flyby** (Cinema Overhead — Doppler front-to-rear zenith pass)
  - **Concert Hall 360° Stage** (Spatial Music — warm acoustic ensemble orbit + canopy bloom)
  - **3D Elevation Helix** (Calibration — continuous ear-to-ceiling timbre sweep)

### 3. Output & Routing Page + Persistent 12-Channel Bus Meter
- **4 Audio Backends**:
  1. **Windows Spatial Sound (`ISpatialAudioClient`)** — 12 static bed objects (required for height speakers over HDMI). Auto-selected on first launch when available.
  2. **Native WASAPI Shared** — endpoint mix format & exact Windows channel mask.
  3. **Native WASAPI Exclusive** — 12-ch (7.1.4) or 8-ch direct PCM for multichannel USB/PCIe interfaces.
  4. **Web Audio (`AudioWorklet`)** — Chromium discrete multichannel fallback (Windows channel-mask order).
- **Strict 1-to-1 Channel Map Matrix** with Windows Mask, SMPTE/ITU, and Film presets, per-row `TEST` buttons, and one-click JSON diagnostics copy.

---

## Development & Building

```bash
npm install
npm run typecheck
npm test
npm run test:e2e-routing
npm run build
```

### Building the Native Windows Helper (Windows / MSVC)

```powershell
cmake -S native/win-audio-helper -B native/win-audio-helper/build -G "Visual Studio 17 2022" -A x64
cmake --build native/win-audio-helper/build --config Release
npm run package:win
```

### Automated Releases (GitHub Actions)
Push a tag `v1.0.0` (or trigger `workflow_dispatch`) to run `.github/workflows/release.yml` on `windows-latest`, which compiles `win-audio-helper.exe` with MSVC, runs unit tests, builds the NSIS installer and `.zip`, and publishes a GitHub Release.
