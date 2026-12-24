/**
 * Can everyone on the internet read this repository? Without a login, GitHub gives the code of a public one only.
 * The question has no name and no password in it. `null` means that nobody knows it now.
 */
export async function isPublic(repository, ask = fetch) {
  const status = await ask(`https://github.com/${repository}/info/refs?service=git-upload-pack`, { credentials: "omit", redirect: "manual", signal: AbortSignal.timeout(8000) })
    .then((answer) => { answer.body?.cancel().catch(() => {}); return answer.status; }, () => 0);
  return { 200: true, 401: false }[status] ?? null;
}
