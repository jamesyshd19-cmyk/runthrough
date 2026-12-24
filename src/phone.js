// A phone has no terminal, so it cannot join or start a team. The app and the page of an invitation both ask here.
const { userAgent, maxTouchPoints } = navigator;

// An iPad says that it is a Mac, but a Mac has no touch screen.
const isApple = /iPhone|iPad|iPod/.test(userAgent) || (/Mac/.test(userAgent) && maxTouchPoints > 1);
export const hasNoKeys = isApple || /Android|Mobile/.test(userAgent);

/** The menu of the phone sends the link to a computer. A browser without that menu runs `copy`. */
export async function sendLink(title, url, copy) {
  if (navigator.share) {
    try {
      return await navigator.share({ title, url });
    } catch (error) {
      if (error.name === "AbortError") return; // The person closed it.
    }
  }
  await copy();
}
