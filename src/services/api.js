const BASE_URL = process.env.REACT_APP_API_URL || 'http://localhost:5000';

async function check(res) {
  if (res.ok) return res;
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && /^https:\/\//.test(data.redirect || '')) window.location.assign(data.redirect);
  const error = new Error(data.error || 'Something went wrong. Please try again.');
  error.status = res.status;
  throw error;
}

function send(path, method = 'GET', body, options = {}) {
  return fetch(BASE_URL + path, {
    method,
    credentials: 'include',
    ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    ...options,
  }).catch((error) => {
    if (error.name === 'AbortError') throw error;
    throw new Error('Could not reach CTL AI. Check your connection and try again.');
  }).then(check);
}

export const api = (path, method, body) => send(path, method, body).then((res) => res.json());
export const callbackUrl = `${BASE_URL}/connectors/callback`;
export const fileUrl = (id, inline) => `${BASE_URL}/files/${encodeURIComponent(id)}${inline ? '?inline=1' : ''}`;
export const exportUrl = (id, format) => `${BASE_URL}/sessions/${encodeURIComponent(id)}/export?format=${format}`;

export const fetchBlob = (url) => send(url.slice(BASE_URL.length)).then((res) => res.blob());
export const canvasUrl = (id, format) => `${BASE_URL}/canvases/${encodeURIComponent(id)}/export?format=${format}`;

/** Sends a message and calls onEvent for every event until the answer ends. */
export async function streamChat(body, signal, onEvent) {
  const res = await send('/ask-stream', 'POST', body, { signal });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop();
    parts.forEach((part) => part.startsWith('data: ') && onEvent(JSON.parse(part.slice(6))));
  }
}

/** Uploads one file. XMLHttpRequest is used because fetch cannot report upload progress. */
export function uploadFile(file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append('files', file);
    xhr.open('POST', `${BASE_URL}/upload-file`);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onerror = () => reject(new Error('Upload failed. Check your connection.'));
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* nginx error pages are HTML */ }
      if (xhr.status === 200) resolve(data.files[0]);
      else reject(new Error(data.error || (xhr.status === 413 ? 'This file is too large.' : 'Upload failed. Please try again.')));
    };
    xhr.send(form);
  });
}
