const get = id => document.getElementById(id);
const agent = get('agent');
const status = get('status');
const start = get('start');
const keyInput = get('api-key');
get('forget').addEventListener('click', async () => {
  try {
    await jsonRequest('/forget-key', { method: 'POST' });
    location.reload();
  } catch (error) {
    status.textContent = error.message;
  }
});
const free = get('free');
const rehearsal = () => agent.value === 'garage' && free.checked;
function updateStart() {
  start.disabled = Boolean(call) || !(rehearsal() || config?.voice || keyInput.value.trim().startsWith('sk-'));
}
function showMode() {
  get('practice-choice').hidden = agent.value !== 'garage';
  get('notice').hidden = !rehearsal();
  get('key-entry').hidden = rehearsal() || config.voice;
  get('saved-info').hidden = rehearsal() || !config.saved;
  start.textContent = rehearsal() ? 'Start free call' : 'Start OpenAI call';
  status.textContent = rehearsal() ? 'Ready for a free test.' : config.voice ? 'Ready for an OpenAI call.' : 'Paste your key and press Enter to start a call.';
  updateStart();
}
free.addEventListener('change', showMode);
keyInput.addEventListener('input', updateStart);
keyInput.addEventListener('keydown', event => {
  if (event.key === 'Enter') start.click();
});
const end = get('end');
const remote = get('remote');
let config;
let call;

async function jsonRequest(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function saveRequest(profile, values) {
  return jsonRequest('/requests?profile=' + encodeURIComponent(profile), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(values),
  });
}

async function refreshInbox() {
  try {
    const records = await jsonRequest('/requests');
    get('records').replaceChildren(...records.map(record => {
      const item = document.createElement('li');
      const summary = document.createElement('strong');
      summary.textContent = config.profiles[record.profile].name + ' · ' + record.service;
      item.append(summary);
      for (const value of [
        record.name + ' · ' + record.phone, record.details,
        record.preference && 'Preferred: ' + record.preference,
        new Date(record.createdAt).toLocaleString('en-GB', { timeZone: 'Europe/London' }) + ' UK time',
      ].filter(Boolean)) {
        const paragraph = document.createElement('p');
        paragraph.textContent = value;
        item.append(paragraph);
      }
      return item;
    }));
    get('inbox-status').textContent = records.length ? '' : 'No requests yet.';
  } catch (error) {
    get('inbox-status').textContent = error.message;
  }
}

function finish(message) {
  const previous = call;
  call = undefined;
  if (previous?.practice) {
    stopListening();
    window.speechSynthesis?.cancel();
    get('practice').hidden = true;
    get('reply').value = '';
  }
  free.disabled = false;
  previous?.controller.abort();
  previous?.peer?.close();
  previous?.stream?.getTracks().forEach(track => track.stop());
  remote.srcObject = null;
  agent.disabled = false;
  end.disabled = true;
  keyInput.disabled = false;
  get('forget').disabled = false;
  updateStart();
  status.textContent = message;
}

function send(channel, event) {
  if (channel.readyState === 'open') channel.send(JSON.stringify(event));
}

async function handleVoiceEvent(current, channel, event) {
  if (call !== current) return;
  if (event.type === 'error') {
    status.textContent = event.error?.message || 'Voice service error.';
  }
  if (event.type !== 'response.done' || event.response?.status !== 'completed') return;
  const calls = event.response.output.filter(item => item.type === 'function_call');
  if (!calls.length) return;
  for (const item of calls) {
    let output;
    try {
      if (item.name !== 'save_request') throw new Error('Unknown tool.');
      if (current.saving && !current.saved) throw new Error('A request is already being saved.');
      if (!current.saved) {
        current.saving = true;
        try {
          current.saved = await saveRequest(current.profile, JSON.parse(item.arguments));
        } finally {
          current.saving = false;
        }
        void refreshInbox();
      }
      output = { ok: true, id: current.saved.id };
    } catch (error) {
      output = { ok: false, error: error.message };
    }
    send(channel, {
      type: 'conversation.item.create',
      item: { type: 'function_call_output', call_id: item.call_id, output: JSON.stringify(output) },
    });
  }
  send(channel, { type: 'response.create' });
}

start.addEventListener('click', async () => {
  const current = { profile: agent.value, controller: new AbortController() };
  call = current;
  free.disabled = true;
  keyInput.disabled = true;
  get('forget').disabled = true;
  agent.disabled = start.disabled = true;
  end.disabled = false;
  if (rehearsal()) {
    beginPractice(current);
    return;
  }
  status.textContent = 'Connecting. Allow microphone access when prompted.';
  const timeout = setTimeout(() => {
    if (call === current && current.peer?.connectionState !== 'connected') finish('Connection timed out.');
  }, 35000);
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (call !== current) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    current.stream = stream;
    const peer = current.peer = new RTCPeerConnection();
    peer.addEventListener('connectionstatechange', () => {
      if (call !== current) return;
      if (peer.connectionState === 'connected') clearTimeout(timeout);
      if (peer.connectionState === 'failed') finish('Voice connection failed.');
    });
    peer.addEventListener('track', event => {
      remote.srcObject = event.streams[0] || new MediaStream([event.track]);
      void remote.play().catch(() => {
        remote.controls = true;
        if (call === current) status.textContent = 'Select play to hear the receptionist.';
      });
    });
    stream.getTracks().forEach(track => peer.addTrack(track, stream));
    const channel = peer.createDataChannel('oai-events');
    channel.addEventListener('open', () => {
      if (call !== current) return;
      status.textContent = 'Call connected.';
      send(channel, { type: 'response.create' });
    });
    channel.addEventListener('close', () => {
      if (call === current) finish('Voice connection closed.');
    });
    channel.addEventListener('message', event => {
      void handleVoiceEvent(current, channel, JSON.parse(event.data));
    });
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    const headers = { 'Content-Type': 'application/sdp' };
    if (!config.voice) headers.Authorization = 'Bearer ' + keyInput.value.trim();
    if (!config.voice && get('remember').checked) headers['X-Remember-Key'] = 'yes';
    keyInput.value = '';
    const answer = await fetch('/voice?profile=' + encodeURIComponent(current.profile), {
      method: 'POST',
      headers,
      redirect: 'error',
      body: offer.sdp,
      signal: current.controller.signal,
    });
    if (answer.headers.get('X-Key-Saved') === 'yes') {
      config.voice = true;
      get('key-entry').hidden = true;
      get('saved-info').hidden = false;
    }
    if (!answer.ok) throw new Error((await answer.json()).error);
    if (call === current) await peer.setRemoteDescription({ type: 'answer', sdp: await answer.text() });
  } catch (error) {
    if (call === current) finish(error.message);
  }
});

end.addEventListener('click', () => finish('Call ended.'));
get('refresh').addEventListener('click', () => void refreshInbox());
get('request').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form));
  values.confirmed = values.confirmed === 'on';
  get('save').disabled = true;
  try {
    await saveRequest(agent.value, values);
    form.reset();
    get('result').textContent = 'Saved for staff review.';
    await refreshInbox();
  } catch (error) {
    get('result').textContent = error.message;
  } finally {
    get('save').disabled = false;
  }
});

try {
  config = await jsonRequest('/config');
  for (const [id, profile] of Object.entries(config.profiles)) {
    agent.add(new Option(profile.name, id));
  }
  const showProfile = () => {
    get('description').textContent = config.profiles[agent.value].examples;
    showMode();
  };
  agent.addEventListener('change', showProfile);
  showProfile();
  for (const [id, [label, limit]] of Object.entries(config.fields)) {
    const wrapper = document.createElement('div');
    wrapper.className = 'field';
    const caption = document.createElement('label');
    caption.htmlFor = id;
    caption.textContent = label;
    const input = document.createElement(id === 'details' ? 'textarea' : 'input');
    input.id = input.name = id;
    input.maxLength = limit;
    input.required = ['name', 'phone', 'service'].includes(id);
    if (id === 'phone') input.type = 'tel';
    wrapper.append(caption, input);
    get('fields').append(wrapper);
  }
  get('save').disabled = false;
  await refreshInbox();
} catch (error) {
  status.textContent = error.message;
}

const steps = [
  ['service', 'Hello, this is the garage demo receptionist. What service do you need?'],
  ['details', 'What is your registration or vehicle model? You can say skip.'],
  ['preference', 'When would you prefer to come in? The team will confirm availability and prices.'],
  ['name', 'What name should I put on the request?'],
  ['phone', 'What number should the team call? Please say each digit separately.'],
];

function phoneDigits(text) {
  const words = 'zero one two three four five six seven eight nine'.split(' ');
  return text.toLowerCase().replace(/\boh\b/g, '0')
    .replace(/[a-z]+/g, word => words.includes(word) ? String(words.indexOf(word)) : word)
    .replace(/[ ()-]/g, '');
}

function advancePractice(state, answer) {
  const { values } = state;
  const command = answer.toLowerCase().replace(/[.!?]+$/, '').trim();
  if (['cancel', 'stop'].includes(command)) return { cancelled: true };
  if (command === 'start over') {
    state.index = 0;
    state.values = {};
    return { prompt: steps[0][1] };
  }
  if (state.index === steps.length) {
    if (['yes', 'yes please', 'confirm'].includes(command)) return { save: true };
    if (['no', 'no thanks'].includes(command)) return { cancelled: true };
    return { prompt: 'Say yes to save, no to cancel, or start over to change details.' };
  }
  const [field, question] = steps[state.index];
  if (!command || command === 'repeat') return { prompt: question };
  if (field === 'phone') {
    answer = phoneDigits(answer.replace(/[.!?]+$/, ''));
    if (!/^\+?\d{7,15}$/.test(answer)) return { prompt: 'Please repeat the callback number or type the digits.' };
  }
  if (field === 'name' && answer.length > 100) return { prompt: 'Please use a shorter name.' };
  values[field] = field === 'details' && command === 'skip' ? '' : answer;
  state.index++;
  if (steps[state.index]) return { prompt: steps[state.index][1] };
  const summary = [values.service, values.details, values.preference, values.name, values.phone.split('').join(' ')].filter(Boolean);
  return { prompt: summary.join(', ') + '. May I save this callback request? Say yes, no or start over.' };
}

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const reply = get('reply');
const hint = get('hint');
const speak = get('speak');
let listener;

function stopListening() {
  const previous = listener;
  listener = undefined;
  previous?.abort();
  speak.disabled = !Recognition;
}

function say(message) {
  status.textContent = message;
  if (!window.speechSynthesis) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(message);
  utterance.lang = 'en-GB';
  window.speechSynthesis.speak(utterance);
}

function beginPractice(current) {
  current.practice = { index: 0, values: {} };
  get('practice').hidden = false;
  speak.disabled = !Recognition;
  hint.textContent = Recognition ? 'Tap Speak for each answer or type a reply.' : 'Voice input unavailable here. Type a reply or try Chrome.';
  say(steps[0][1]);
}

speak.addEventListener('click', () => {
  window.speechSynthesis?.cancel();
  const mic = new Recognition();
  listener = mic;
  mic.lang = 'en-GB';
  speak.disabled = true;
  hint.textContent = 'Listening…';
  mic.onresult = event => {
    if (listener !== mic) return;
    reply.value = event.results[0][0].transcript;
    get('practice').requestSubmit();
  };
  mic.onerror = mic.onend = () => {
    if (listener !== mic) return;
    listener = undefined;
    speak.disabled = false;
    hint.textContent = 'No speech captured. Check microphone access, try again or type your reply.';
  };
  try {
    mic.start();
  } catch {
    mic.onerror();
  }
});

get('practice').addEventListener('submit', async event => {
  event.preventDefault();
  const current = call;
  if (!current?.practice || current.saving) return;
  stopListening();
  const answer = reply.value.trim();
  reply.value = '';
  hint.textContent = 'You said “' + answer + '”';
  const result = advancePractice(current.practice, answer);
  if (result.prompt) return say(result.prompt);
  let message = 'Cancelled. Nothing saved.';
  if (result.save) {
    current.saving = true;
    speak.disabled = end.disabled = true;
    try {
      await saveRequest('garage', { ...current.practice.values, confirmed: true });
      message = 'Request saved in the staff inbox. The garage still needs to confirm the booking.';
      void refreshInbox();
    } catch (error) {
      current.saving = false;
      end.disabled = false;
      speak.disabled = !Recognition;
      return say(error.message + ' Say yes to retry or start over to edit.');
    }
  }
  finish(message);
  say(message);
});
