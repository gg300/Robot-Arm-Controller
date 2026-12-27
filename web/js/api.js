// Talks to the Flask server. Every function returns {ok: true, data} or {ok: false, error}
// where error is {stage, messages: [text]} so the page can always show something readable.

async function request(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch (e) {
    return { ok: false, error: { stage: "network", messages: ["Cannot reach the server. Is it running? (" + e.message + ")"] } };
  }
  let body = null;
  try {
    body = await response.json();
  } catch (e) {
    return { ok: false, error: { stage: "server", messages: ["The server sent an unreadable answer (status " + response.status + ")."] } };
  }
  if (!response.ok) {
    const err = body && body.error ? body.error : { stage: "server", messages: ["Server error " + response.status] };
    return { ok: false, error: err };
  }
  return { ok: true, data: body };
}

export const getDefault = (kind = "conveyor") => request("/api/default" + (kind === "table" ? "?mode=table" : ""));
export const getFirmware = () => request("/api/firmware");
export const runScenario = (scenario) =>
  request("/api/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(scenario) });
