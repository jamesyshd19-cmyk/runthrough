"use strict";

// Put the full https address of a support page here. While it is empty, the link stays hidden.
const SUPPORT_URL = "";

if (SUPPORT_URL) {
  const support = document.getElementById("support");
  support.querySelector("a").href = SUPPORT_URL;
  support.hidden = false;
}

// The first time a visitor reaches “If it breaks”, the picture starts before the failure and changes once.
// Without JavaScript, or with reduced motion, the switch stays on “It broke”.
const pair = document.querySelector(".pair");
const works = document.getElementById("works");
const broke = document.getElementById("broke");

if ("IntersectionObserver" in window && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
  let timer;
  const stop = () => { watcher.disconnect(); clearTimeout(timer); };
  const watcher = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return;
    works.checked = true;
    const inView = entry.intersectionRatio >= 0.6 || entry.intersectionRect.height >= entry.rootBounds.height * 0.6;
    if (!inView) return;
    stop();
    timer = setTimeout(() => { broke.checked = true; }, 1800);
  }, { threshold: [0, 0.2, 0.4, 0.6] });
  watcher.observe(pair);
  // The visitor's own choice always wins.
  for (const type of ["change", "focusin", "pointerdown"]) pair.closest("fieldset").addEventListener(type, stop);
}
