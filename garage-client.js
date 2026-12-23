import { Conversation } from '@elevenlabs/client';
const start = document.getElementById('start');
const end = document.getElementById('end');
const enableAudio = document.getElementById('enable-audio');
const state = document.getElementById('state');
const result = document.getElementById('result');
let active;
function reset(current, message) {
  if (active !== current) return;
  clearTimeout(current.connectionTimer);
  active = undefined;
  state.textContent = message;
  enableAudio.hidden = true;
  if (!current.attempted) {
    result.textContent = current.connected
      ? 'No callback request was sent.'
      : 'The call ended before the receptionist connected.';
  }
  start.disabled = false;
  end.disabled = true;
}
start.disabled = false;
state.textContent = 'Ready to call.';
start.onclick = async () => {
  const current = {};
  active = current;
  start.disabled = true;
  end.disabled = false;
  result.textContent = 'To request a callback, confirm your details and give permission when asked.';
  state.textContent = 'Connecting… Allow microphone access when prompted.';
  current.connectionTimer = setTimeout(() => {
    if (active === current && !current.connected) {
      state.textContent = 'Still waiting for the voice connection. If you already allowed the microphone, tap End call and try again.';
    }
  }, 12000);
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Open this page in Safari or Chrome to use the microphone.');
    current.session = await Conversation.startSession({
      agentId: start.dataset.agent,
      connectionType: 'webrtc',
      clientTools: callbackTools(current),
      onConnect() {
        if (active !== current) return;
        clearTimeout(current.connectionTimer);
        current.connected = true;
        enableAudio.hidden = false;
        state.textContent = 'Connected. If you hear silence, tap Enable sound.';
      },
      onError(message) {
        current.error = message;
        if (active === current) state.textContent = message;
      },
      onDisconnect(details) {
        const message = details?.message || details?.closeReason || details?.context?.reason;
        const when = current.connected ? 'Call disconnected' : 'Voice connection failed during setup';
        reset(current, (current.error || message) ? when + '. ' + (current.error || message) : when + '.');
      }
    });
    if (active !== current) await current.session.endSession();
  } catch (error) {
    reset(current, error.name === 'NotAllowedError' ? 'Allow microphone access or open this page in Safari or Chrome.' : error.message);
  }
};
end.onclick = async () => {
  const current = active;
  reset(current, 'Call ended.');
  await current.session?.endSession();
};
enableAudio.onclick = async () => {
  const current = active;
  const audio = [...document.querySelectorAll('audio')].find(element =>
    element.srcObject?.getAudioTracks().some(track => track.readyState === 'live'));
  if (!audio) {
    state.textContent = 'Waiting for the receptionist’s audio. Say hello and try again.';
    return;
  }
  try {
    await audio.play();
    if (active === current) state.textContent = 'Sound enabled. Say hello if you missed the greeting.';
  } catch {
    if (active === current) state.textContent = 'Could not play the receptionist’s audio. Tap Enable sound to retry.';
  }
};
function callbackTools(current) {
  let saved = false;
  let pending = false;
  return {
    async save_garage_request(values) {
      if (active !== current || values?.confirmed !== true) return JSON.stringify({ok:false,message:'An active call and explicit consent are required.'});
      if (saved || pending) return 'A request was already submitted. Do not create another.';
      current.attempted = true;
      pending = true;
      result.textContent = 'Sending your callback request…';
      try {
        const response = await fetch('./callback',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(values)});
        const reply = await response.json();
        saved = response.ok && reply.ok === true;
        if (!active || active === current) {
          result.textContent = saved ? 'Callback request received. Booking pending staff confirmation.' : 'Request failed. Check the details and try again.';
        }
        return JSON.stringify(reply);
      } catch {
        if (!active || active === current) result.textContent = 'Could not verify the request. Please check with the garage.';
        return 'Submission unverified. Do not claim success.';
      } finally { pending = false; }
    }
  };
}
