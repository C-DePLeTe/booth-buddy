// Talks to the sheet script.

/** Sends one request and returns the answer. Throws with words that can be shown on the screen. */
export async function ask({ url, key }, request) {
  let answer;
  try {
    // text/plain avoids an extra browser check that Apps Script doesn't answer.
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ key, ...request }),
      signal: AbortSignal.timeout(60000),
    });
    answer = await response.json();
  } catch {
    throw new Error('No answer from the sheet. Nothing is lost, and it is safe to press again. If you have signal, check the script URL.');
  }
  if (!answer.done) throw new Error(answer.error);
  return answer;
}
