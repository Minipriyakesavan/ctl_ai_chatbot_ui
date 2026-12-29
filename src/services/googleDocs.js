/**
 * Puts a document into the person's own Google Drive as a Google Doc.
 *
 * The sign-in happens in the browser and its token is never sent to our server or saved. The permission asked for,
 * drive.file, only reaches files this app makes. Without REACT_APP_GOOGLE_CLIENT_ID the document is copied instead
 * and an empty Google Doc is opened to paste it into.
 */
import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import Markdown from '../components/Markdown';
import { fetchBlob } from './api';

const CLIENT_ID = process.env.REACT_APP_GOOGLE_CLIENT_ID;
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=webViewLink';
const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
let script;

function loadSignIn() {
  script = script || new Promise((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = 'https://accounts.google.com/gsi/client';
    tag.onload = resolve;
    tag.onerror = () => { script = undefined; tag.remove(); reject(new Error('Could not reach Google. Check your connection.')); };
    document.head.appendChild(tag);
  });
  return script;
}

async function signIn() {
  await loadSignIn();
  return new Promise((resolve, reject) => {
    const failed = () => reject(new Error('Google sign-in was not finished.'));
    window.google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: 'https://www.googleapis.com/auth/drive.file',
      callback: (r) => (r.access_token ? resolve(r.access_token) : failed()),
      error_callback: failed,
    }).requestAccessToken();
  });
}

function copyAndPaste(text, title) {
  const box = document.createElement('div'); // never put on the page
  const root = createRoot(box);
  flushSync(() => root.render(<>{!/^\s*# /.test(text) && <h1>{title}</h1>}<Markdown text={text} /></>));
  const html = box.innerHTML;
  root.unmount();
  const copy = (e) => { e.clipboardData.setData('text/html', html); e.clipboardData.setData('text/plain', text); e.preventDefault(); };
  document.addEventListener('copy', copy);
  document.execCommand('copy'); // works on plain http too, and stays inside the click
  document.removeEventListener('copy', copy);
  window.open('https://docs.new', '_blank', 'noopener');
}

export async function openInGoogleDocs({ text, title, wordUrl, before }) {
  if (!CLIENT_ID) {
    copyAndPaste(text, title); // first, while the browser still allows a new tab for this click
    await before();
    return { pasted: true };
  }
  const token = await signIn();
  if (!(await before())) throw new Error('Your last change could not be saved.');
  const word = await fetchBlob(wordUrl);
  const body = new FormData();
  body.append('metadata', new Blob([JSON.stringify({ name: title, mimeType: 'application/vnd.google-apps.document' })], { type: 'application/json' }));
  body.append('file', new Blob([word], { type: WORD }));
  const res = await fetch(UPLOAD, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body });
  if (!res.ok) throw new Error('Google Drive did not accept the document. Please try again.');
  return { url: (await res.json()).webViewLink };
}
