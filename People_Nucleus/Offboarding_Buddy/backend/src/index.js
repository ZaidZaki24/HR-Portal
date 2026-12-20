require("dotenv").config();

/* Behind a corporate proxy (JazzWorld's OpenShift), every outbound call to Groq
   and Anam has to go through it, but Node's built-in fetch ignores HTTP(S)_PROXY.
   This makes it honour them (and NO_PROXY) for every fetch in the app. Hosts
   without a proxy set (local dev, Render) skip this entirely. */
const PROXY = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
if (PROXY) {
  const { EnvHttpProxyAgent, setGlobalDispatcher } = require("undici");
  setGlobalDispatcher(new EnvHttpProxyAgent());
  // host only: a proxy URL can carry credentials
  console.log(`Outbound HTTP goes through proxy ${new URL(PROXY).host}`);
}

const { createApp } = require("./app");
const { startOutbox } = require("./outbox");
const sentimentModel = require("./services/sentiment");
const { activeModel } = require("./services/llm");

const app = createApp();

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`JazzWorld exit-interview backend listening on :${PORT}`);
  console.log(`Interview AI: ${activeModel()}`);
  // retries emails that couldn't go out at once (e.g. disclosure notices to ER)
  startOutbox();
  // insight coding for finished interviews not coded yet, and the nightly alert run
  require("./insights/jobs").resumePending().then(n => n && console.log(`insight coding: ${n} finished interview(s) queued`)).catch(e => console.error("insight resume failed", e.message));
  require("./routes/insights").startNightly();
  // ~13s cold start for the classifier weights — pay it at boot, not on an employee's
  // first answer. Non-blocking: the server is already accepting requests.
  sentimentModel.warmUp();
});
