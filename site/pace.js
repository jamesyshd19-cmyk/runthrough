// Decides how good the picture of the marble run is, so that it runs well on each computer. It only counts, so that a test can play a slow computer.

/** `last` is the number of the lightest picture, and 0 is the best one. `next(gap)` gets the time since the picture before, in milliseconds. It returns a new level, "stop", or null. */
export function openPace(last) {
  let level = 0, late = 24, trial = 10, isTrial = false, good = 0, bad = 0, spent = 0, lost = 0, pictures = 0;
  const wait = (time) => { spent = -time; lost = pictures = 0; };
  const go = (to, time = 300) => { level = to; good = bad = 0; wait(time); return level; };
  wait(700); // The first moment does not count, because everything starts then.
  return {
    /** Something else kept the page busy, for example a new size of the window. */
    skip: () => wait(300),
    next(gap) {
      const time = Math.min(100, Math.max(0, gap)); // One long wait comes from something else. A slow computer has many.
      spent += time;
      if (spent < time) return null;
      pictures += 1;
      if (gap > late) lost += time;
      if (spent < 700) return null;
      const isLate = lost > spent * 0.35, mean = spent / pictures;
      wait(0);
      if (!isLate) {
        bad = 0;
        good += 1;
        if (good > 3) isTrial = false; // The better picture works.
        if (!level || good < trial) return null;
        isTrial = true; // It is fast for some time now, so perhaps something else was slow before. One level better.
        return go(level - 1);
      }
      good = 0;
      if (isTrial) trial *= 4; // It was too much, so the next try comes much later.
      isTrial = false;
      if (level < last) return go(Math.min(last, level + (mean > 50 ? 3 : 1))); // Far too slow: not one step after the other.
      if (late === 24 && mean < 40) { // Some computers show only 30 pictures in a second to save power. Then a lighter picture does not help.
        late = 40;
        return go(Math.min(1, last));
      }
      bad += 1;
      return bad < 3 ? null : "stop";
    },
  };
}
