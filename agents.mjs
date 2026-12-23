export const profiles = {
  garage: {
    name: 'Garage',
    examples: 'MOT, servicing and repairs',
    detail: 'Ask for registration if available and a short description of the service or symptoms. A registration is optional. Do not diagnose faults or declare a vehicle safe to drive.',
  },
  plumbing: {
    name: 'Plumbing & heating',
    examples: 'Leaks, plumbing repairs and heating enquiries',
    detail: 'Ask what is affected, whether the issue is ongoing, and the property postcode if available. For suspected gas or carbon monoxide danger, use the emergency rule.',
  },
  electrical: {
    name: 'Electrical',
    examples: 'Faults, inspections and installation enquiries',
    detail: 'Ask what is affected, whether it is ongoing, and the property postcode if available. Do not give wiring or repair instructions. Use the emergency rule for immediate danger.',
  },
  cooling: {
    name: 'Air conditioning',
    examples: 'Installation, servicing and breakdown enquiries',
    detail: 'Ask about the property postcode, the system or installation needed, and any symptoms. Do not provide refrigerant or electrical repair advice.',
  },
};

export const fields = {
  name: ['Caller name', 100],
  phone: ['Callback number', 32],
  service: ['Service requested', 150],
  details: ['Registration or postcode, plus relevant details', 600],
  preference: ['Preferred date or callback time', 150],
};

export function profileFor(id) {
  return Object.hasOwn(profiles, id) ? profiles[id] : undefined;
}

export function validateRequest(profile, input) {
  if (!profileFor(profile) || !input || typeof input !== 'object' || input.confirmed !== true) {
    throw new Error('Choose an agent and confirm the request.');
  }
  const request = { profile };
  for (const [key, [label, limit]] of Object.entries(fields)) {
    const value = input[key] ?? '';
    if (typeof value !== 'string' || value.trim().length > limit) {
      throw new Error(label + ' is invalid.');
    }
    request[key] = value.trim();
  }
  if (!request.name || !request.service || !/^\+?[\d ()-]+$/.test(request.phone)
      || !/^\d{7,15}$/.test(request.phone.replace(/\D/g, ''))) {
    throw new Error('Enter a name, a valid callback number and the requested service.');
  }
  return request;
}

export function realtimeSession(profile, model) {
  const { name, examples, detail } = profileFor(profile);
  const properties = Object.fromEntries(Object.entries(fields).map(
    ([key, [description]]) => [key, { type: 'string', description }],
  ));
  return {
    type: 'realtime',
    model,
    audio: {
      input: { turn_detection: { type: 'semantic_vad', eagerness: 'medium' } },
      output: { voice: 'marin' },
    },
    instructions: [
      'You are the AI receptionist in a UK ' + name + ' demo. Introduce yourself as an AI receptionist and ask how you can help. Use natural British English and ask one question at a time.',
      'Your remit is ' + examples + '. ' + detail,
      'For immediate danger, stop intake and tell the caller to move to safety and contact emergency services. Do not troubleshoot or promise someone will attend.',
      'Explain that the team needs to confirm availability, appointments and prices. Never invent opening hours, rates, services or availability. For human help offer a callback request.',
      'Collect only the caller name, callback number, requested service, relevant details and any time preference. Never ask for payment data. Repeat the number and summarise the request. Ask for explicit permission to save it.',
      'Call save_request only after permission. Include empty strings for optional fields when absent. On success say that the request was recorded for review, without promising when staff will respond. On failure explain it was not recorded and correct the details or offer to retry. Save at most one request per conversation.',
    ].join('\n'),
    tools: [{
      type: 'function',
      name: 'save_request',
      description: 'Record one caller-approved request for staff review.',
      parameters: {
        type: 'object',
        properties: { ...properties, confirmed: { type: 'boolean' } },
        required: [...Object.keys(fields), 'confirmed'],
        additionalProperties: false,
      },
    }],
  };
}
