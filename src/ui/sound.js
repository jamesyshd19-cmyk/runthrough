// Two short sounds for a practice run. The browser makes them, so there are no sound files.

let audio = null;

/** Browsers allow sound only after a click, so call this when the user starts a run. */
export function wakeSound() {
  try {
    audio ??= new AudioContext();
    audio.resume();
  } catch {
    // The run still works without sound.
  }
}

function beep(frequency, delay) {
  const start = audio.currentTime + delay;
  const tone = audio.createOscillator();
  const volume = audio.createGain();
  tone.frequency.value = frequency;
  // Fade in and out, because a sudden start or stop makes a click.
  volume.gain.setValueAtTime(0, start);
  volume.gain.linearRampToValueAtTime(0.25, start + 0.02);
  volume.gain.linearRampToValueAtTime(0, start + 0.18);
  tone.connect(volume).connect(audio.destination);
  tone.start(start);
  tone.stop(start + 0.2);
}

/** One beep means 10 seconds left. Two lower beeps mean the time is up. */
export function playCue(cue) {
  if (!audio || !cue) return;
  if (cue === "soon") {
    beep(660, 0);
  } else {
    beep(440, 0);
    beep(440, 0.25);
  }
}
