// 효과음과 배경음악을 코드로 합성한다. 외부 샘플이나 녹음은 하나도 쓰지 않고, 사인파와
// 시드 고정 노이즈만으로 만들기 때문에 같은 코드면 언제 돌려도 바이트가 똑같이 나온다
// (validate-audio-assets가 다시 합성해서 해시를 비교한다). Math.random과 시계는 쓰지 않는다.

export const SAMPLE_RATE = 22050;

const TAU = Math.PI * 2;
const midiToHz = (midi) => 440 * 2 ** ((midi - 69) / 12);

/** 시드 고정 LCG. 노이즈가 매번 같아야 해시가 고정된다. */
function createNoise(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2147483648 - 1;
  };
}

function createBuffer(seconds) {
  return new Float64Array(Math.round(seconds * SAMPLE_RATE));
}

/** 버퍼 길이를 넘는 꼬리를 앞쪽으로 감아 넣는다. 배경음악이 이음매 없이 반복되게 하려고. */
function mix(buffer, startSeconds, samples, { gain = 1, wrap = false } = {}) {
  const start = Math.round(startSeconds * SAMPLE_RATE);
  for (let index = 0; index < samples.length; index += 1) {
    let target = start + index;
    if (target >= buffer.length) {
      if (!wrap) break;
      target %= buffer.length;
    }
    buffer[target] += samples[index] * gain;
  }
}

/** 공격·감쇠 엔벨로프. 시작과 끝에서 0으로 붙여 딸깍 소리가 나지 않게 한다. */
function envelope(t, duration, attack, decay) {
  if (t < 0 || t >= duration) return 0;
  const attackGain = attack > 0 ? Math.min(1, t / attack) : 1;
  const releaseTime = Math.min(0.012, duration * 0.25);
  const releaseGain = Math.min(1, (duration - t) / releaseTime);
  return attackGain * Math.exp(-t / decay) * releaseGain;
}

/** 류트처럼 뜯는 소리: 배음마다 감쇠를 다르게 줘서 위 배음이 먼저 사라진다. */
function pluck(frequency, duration, { brightness = 1, decay = 0.9 } = {}) {
  const out = new Float64Array(Math.round(duration * SAMPLE_RATE));
  for (let index = 0; index < out.length; index += 1) {
    const t = index / SAMPLE_RATE;
    let value = 0;
    for (let harmonic = 1; harmonic <= 8; harmonic += 1) {
      if (frequency * harmonic > SAMPLE_RATE / 2.2) break;
      const amplitude = 1 / harmonic ** (1.6 - 0.4 * brightness);
      const harmonicDecay = decay / (1 + harmonic * 0.9);
      value += amplitude * Math.sin(TAU * frequency * harmonic * t) * Math.exp(-t / harmonicDecay);
    }
    out[index] = value * envelope(t, duration, 0.003, 10);
  }
  return out;
}

/** 종소리: 비정수 배음비로 금속성 울림을 낸다. */
function bell(frequency, duration, { decay = 0.35 } = {}) {
  const partials = [[1, 1], [2.0, 0.45], [2.76, 0.3], [5.4, 0.12], [8.93, 0.05]];
  const out = new Float64Array(Math.round(duration * SAMPLE_RATE));
  for (let index = 0; index < out.length; index += 1) {
    const t = index / SAMPLE_RATE;
    let value = 0;
    for (const [ratio, amplitude] of partials) {
      const partialFrequency = frequency * ratio;
      if (partialFrequency > SAMPLE_RATE / 2.2) continue;
      value += amplitude * Math.sin(TAU * partialFrequency * t) * Math.exp(-t / (decay / ratio ** 0.5));
    }
    out[index] = value * envelope(t, duration, 0.002, 10);
  }
  return out;
}

/** 동전이 부딪히는 짧은 금속음. */
function coin(frequency, duration) {
  const out = new Float64Array(Math.round(duration * SAMPLE_RATE));
  for (let index = 0; index < out.length; index += 1) {
    const t = index / SAMPLE_RATE;
    const value = Math.sin(TAU * frequency * t) +
      0.6 * Math.sin(TAU * frequency * 1.5 * t) * Math.exp(-t / 0.03) +
      0.35 * Math.sin(TAU * frequency * 2.42 * t) * Math.exp(-t / 0.02);
    out[index] = value * envelope(t, duration, 0.001, 0.07);
  }
  return out;
}

/** 오카리나 비슷한 부드러운 관악기 소리. 비브라토를 조금 넣는다. */
function ocarina(frequency, duration) {
  const out = new Float64Array(Math.round(duration * SAMPLE_RATE));
  let phase = 0;
  for (let index = 0; index < out.length; index += 1) {
    const t = index / SAMPLE_RATE;
    const vibrato = 1 + 0.004 * Math.sin(TAU * 5.2 * t) * Math.min(1, t / 0.25);
    phase += TAU * frequency * vibrato / SAMPLE_RATE;
    const value = Math.sin(phase) + 0.22 * Math.sin(2 * phase) + 0.06 * Math.sin(3 * phase);
    const attack = Math.min(1, t / 0.04);
    const release = Math.min(1, (duration - t) / 0.06);
    out[index] = value * attack * Math.max(0, release) * (0.85 + 0.15 * Math.exp(-t / 0.3));
  }
  return out;
}

/** 프레임 드럼: 음높이가 빠르게 떨어지는 낮은 사인파. */
function drum(duration, { from = 120, to = 55, decay = 0.16 } = {}) {
  const out = new Float64Array(Math.round(duration * SAMPLE_RATE));
  let phase = 0;
  for (let index = 0; index < out.length; index += 1) {
    const t = index / SAMPLE_RATE;
    const frequency = to + (from - to) * Math.exp(-t / 0.03);
    phase += TAU * frequency / SAMPLE_RATE;
    out[index] = Math.sin(phase) * envelope(t, duration, 0.002, decay);
  }
  return out;
}

/** 필터를 거친 노이즈. highpass면 지글거림·쉐이커, lowpass면 바람 빠지는 소리. */
function filteredNoise(duration, seed, { decay = 0.1, highpass = 0, lowpass = 1 } = {}) {
  const random = createNoise(seed);
  const out = new Float64Array(Math.round(duration * SAMPLE_RATE));
  let low = 0;
  let band = 0;
  for (let index = 0; index < out.length; index += 1) {
    const t = index / SAMPLE_RATE;
    const raw = random();
    low += lowpass * (raw - low);
    band += highpass * (low - band);
    const value = highpass > 0 ? low - band : low;
    out[index] = value * envelope(t, duration, 0.002, decay);
  }
  return out;
}

/** 음높이가 미끄러지는 둥근 사각파. 요리 실패의 "뿌우" 소리. */
function slideTone(fromHz, toHz, duration, { decay = 0.4 } = {}) {
  const out = new Float64Array(Math.round(duration * SAMPLE_RATE));
  let phase = 0;
  let smoothed = 0;
  for (let index = 0; index < out.length; index += 1) {
    const t = index / SAMPLE_RATE;
    const progress = t / duration;
    const frequency = fromHz * (toHz / fromHz) ** progress * (1 + 0.02 * Math.sin(TAU * 7 * t));
    phase += TAU * frequency / SAMPLE_RATE;
    const square = Math.sin(phase) + Math.sin(3 * phase) / 3 + Math.sin(5 * phase) / 5;
    smoothed += 0.35 * (square - smoothed);
    out[index] = smoothed * envelope(t, duration, 0.01, decay);
  }
  return out;
}

function normalize(buffer, peak) {
  let maximum = 0;
  for (const value of buffer) maximum = Math.max(maximum, Math.abs(value));
  if (maximum === 0) return buffer;
  const scale = peak / maximum;
  for (let index = 0; index < buffer.length; index += 1) buffer[index] *= scale;
  return buffer;
}

function renderPurchase() {
  const buffer = createBuffer(0.42);
  mix(buffer, 0, coin(midiToHz(96), 0.25), { gain: 0.8 });
  mix(buffer, 0.075, coin(midiToHz(100), 0.3), { gain: 1 });
  mix(buffer, 0.15, coin(midiToHz(103), 0.27), { gain: 0.55 });
  return normalize(buffer, 0.8);
}

function renderCookSuccess() {
  const buffer = createBuffer(0.75);
  mix(buffer, 0, filteredNoise(0.32, 11, { decay: 0.12, highpass: 0.35, lowpass: 0.9 }), { gain: 0.35 });
  const arpeggio = [72, 76, 79, 84];
  arpeggio.forEach((note, step) => {
    mix(buffer, 0.05 + step * 0.065, pluck(midiToHz(note), 0.5, { brightness: 1.2, decay: 0.5 }), { gain: 0.55 });
  });
  mix(buffer, 0.32, bell(midiToHz(96), 0.42, { decay: 0.25 }), { gain: 0.25 });
  return normalize(buffer, 0.82);
}

function renderCookFailure() {
  const buffer = createBuffer(0.8);
  mix(buffer, 0, filteredNoise(0.25, 23, { decay: 0.08, lowpass: 0.12 }), { gain: 0.6 });
  mix(buffer, 0.04, slideTone(midiToHz(58), midiToHz(53), 0.26, { decay: 0.3 }), { gain: 0.8 });
  mix(buffer, 0.3, slideTone(midiToHz(53), midiToHz(45), 0.48, { decay: 0.35 }), { gain: 0.9 });
  return normalize(buffer, 0.55);
}

function renderOrderComplete() {
  const buffer = createBuffer(0.8);
  mix(buffer, 0, coin(midiToHz(98), 0.2), { gain: 0.6 });
  mix(buffer, 0.06, bell(midiToHz(79), 0.6, { decay: 0.35 }), { gain: 0.8 });
  mix(buffer, 0.18, bell(midiToHz(84), 0.62, { decay: 0.4 }), { gain: 0.9 });
  return normalize(buffer, 0.82);
}

function renderSettlement() {
  const buffer = createBuffer(1.7);
  const fanfare = [[0, 72], [0.13, 76], [0.26, 79]];
  for (const [start, note] of fanfare) mix(buffer, start, pluck(midiToHz(note), 0.5, { brightness: 1.1 }), { gain: 0.6 });
  for (const note of [72, 76, 79, 84]) mix(buffer, 0.42, pluck(midiToHz(note), 1.25, { brightness: 0.9, decay: 1.4 }), { gain: 0.42 });
  mix(buffer, 0.42, ocarina(midiToHz(84), 1.15), { gain: 0.22 });
  mix(buffer, 0.42, drum(0.4, { from: 110, to: 60 }), { gain: 0.5 });
  mix(buffer, 0.44, bell(midiToHz(96), 0.9, { decay: 0.45 }), { gain: 0.18 });
  return normalize(buffer, 0.82);
}

// 가 단조 8마디 (Am F C G Am Dm E Am), 100 BPM. 시작과 끝이 같은 화음이라 반복이 자연스럽다.
const BGM_BPM = 100;
const BGM_CHORDS = [
  { bass: 45, tones: [57, 60, 64] },
  { bass: 41, tones: [53, 57, 60] },
  { bass: 48, tones: [55, 60, 64] },
  { bass: 43, tones: [55, 59, 62] },
  { bass: 45, tones: [57, 60, 64] },
  { bass: 50, tones: [57, 62, 65] },
  { bass: 40, tones: [56, 59, 64] },
  { bass: 45, tones: [57, 60, 64] },
];
// [마디 안 시작 박, 길이(박), MIDI 음]
const BGM_MELODY = [
  [[0, 1.5, 76], [1.5, 0.5, 74], [2, 1, 72], [3, 1, 71]],
  [[0, 2, 72], [2, 1, 69], [3, 1, 72]],
  [[0, 1.5, 76], [1.5, 0.5, 77], [2, 1, 79], [3, 1, 76]],
  [[0, 3, 74], [3, 1, 71]],
  [[0, 1.5, 72], [1.5, 0.5, 74], [2, 1, 76], [3, 1, 72]],
  [[0, 1.5, 77], [1.5, 0.5, 76], [2, 1, 74], [3, 1, 77]],
  [[0, 2, 76], [2, 1, 71], [3, 1, 68]],
  [[0, 3, 69]],
];

function renderTavernBgm() {
  const beat = 60 / BGM_BPM;
  const bar = beat * 4;
  const buffer = createBuffer(bar * BGM_CHORDS.length);
  const wrap = { wrap: true };
  BGM_CHORDS.forEach((chord, barIndex) => {
    const barStart = barIndex * bar;
    mix(buffer, barStart, pluck(midiToHz(chord.bass), beat * 1.9, { brightness: 0.5, decay: 1.2 }), { ...wrap, gain: 0.5 });
    mix(buffer, barStart + beat * 2, pluck(midiToHz(chord.bass + 7), beat * 1.9, { brightness: 0.5, decay: 1.2 }), { ...wrap, gain: 0.38 });
    const [first, second, third] = chord.tones;
    const arpeggio = [first, second, third, first + 12, third, second, third, second];
    arpeggio.forEach((note, step) => {
      const accent = step % 2 === 0 ? 0.24 : 0.17;
      mix(buffer, barStart + step * beat / 2, pluck(midiToHz(note), beat * 1.1, { brightness: 1, decay: 0.45 }), { ...wrap, gain: accent });
    });
    for (const [startBeat, lengthBeats, note] of BGM_MELODY[barIndex]) {
      mix(buffer, barStart + startBeat * beat, ocarina(midiToHz(note), lengthBeats * beat * 0.95), { ...wrap, gain: 0.2 });
    }
    mix(buffer, barStart, drum(0.35), { ...wrap, gain: 0.28 });
    mix(buffer, barStart + beat * 2, drum(0.3, { from: 105, to: 60 }), { ...wrap, gain: 0.16 });
    for (let step = 0; step < 8; step += 1) {
      const shakerGain = step % 2 === 1 ? 0.05 : 0.025;
      mix(buffer, barStart + step * beat / 2, filteredNoise(0.06, 100 + barIndex * 8 + step, { decay: 0.02, highpass: 0.5 }), { ...wrap, gain: shakerGain });
    }
  });
  return normalize(buffer, 0.5);
}

export const AUDIO_ASSET_DEFINITIONS = Object.freeze([
  { assetId: "sfx.purchase", filename: "sfx-purchase.wav", role: "SFX", render: renderPurchase, description: "시장에서 재료를 살 때 동전 세 번 짤랑" },
  { assetId: "sfx.cook_success", filename: "sfx-cook-success.wav", role: "SFX", render: renderCookSuccess, description: "요리 성공: 지글 소리 뒤 올라가는 아르페지오" },
  { assetId: "sfx.cook_failure", filename: "sfx-cook-failure.wav", role: "SFX", render: renderCookFailure, description: "요리 실패: 연기 빠지는 소리와 내려가는 뿌우" },
  { assetId: "sfx.order_complete", filename: "sfx-order-complete.wav", role: "SFX", render: renderOrderComplete, description: "음식 판매: 동전과 두 번 울리는 종" },
  { assetId: "sfx.settlement", filename: "sfx-settlement.wav", role: "SFX", render: renderSettlement, description: "하루 정산: 짧은 팡파레" },
  { assetId: "bgm.tavern", filename: "bgm-tavern.wav", role: "BGM_LOOP", render: renderTavernBgm, description: "식당 배경음악: 가 단조 8마디 류트·오카리나 반복곡" },
]);

/** 16비트 모노 PCM WAV로 인코딩한다. */
export function encodeWav(samples) {
  const dataBytes = samples.length * 2;
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);
  const writeAscii = (offset, text) => { for (let index = 0; index < text.length; index += 1) bytes[offset + index] = text.charCodeAt(index); };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);
  for (let index = 0; index < samples.length; index += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(44 + index * 2, Math.round(clamped * 32767), true);
  }
  return bytes;
}

/** 16비트 모노 PCM WAV를 읽어 -1..1 샘플로 돌려준다. 검증기에서 쓴다. */
export function decodeWav(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));
  if (bytes.length < 44 || ascii(0, 4) !== "RIFF" || ascii(8, 4) !== "WAVE" || ascii(12, 4) !== "fmt " || ascii(36, 4) !== "data") {
    return { ok: false, code: "WAV_HEADER_INVALID" };
  }
  const format = view.getUint16(20, true);
  const channels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const bitsPerSample = view.getUint16(34, true);
  const dataBytes = view.getUint32(40, true);
  if (format !== 1 || channels !== 1 || bitsPerSample !== 16 || 44 + dataBytes !== bytes.length) {
    return { ok: false, code: "WAV_FORMAT_UNSUPPORTED" };
  }
  const samples = new Float64Array(dataBytes / 2);
  for (let index = 0; index < samples.length; index += 1) samples[index] = view.getInt16(44 + index * 2, true) / 32767;
  return { ok: true, sampleRate, samples };
}

export function renderAudioAssets() {
  return AUDIO_ASSET_DEFINITIONS.map((definition) => ({
    assetId: definition.assetId,
    filename: definition.filename,
    role: definition.role,
    description: definition.description,
    bytes: encodeWav(definition.render()),
  }));
}
