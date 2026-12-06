// "Post a job": sends the form to the submitJobAd Cloud Function. Ads go live only after an admin approves them.
import { AUTH_ENABLED, FUNCTIONS_URL } from './config.js';

const form = document.getElementById('form');
const banner = document.getElementById('banner');
const submit = document.getElementById('submit');
const $ = id => document.getElementById(id);

function show(kind, text) {
  banner.hidden = false;
  banner.className = `banner ${kind}`;
  banner.textContent = text;
  banner.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function setErrors(errors) {
  for (const el of form.querySelectorAll('.error')) {
    const key = el.dataset.for;
    el.textContent = errors[key] || '';
    const input = $(key);
    if (input) input.setAttribute('aria-invalid', errors[key] ? 'true' : 'false');
  }
  const first = Object.keys(errors)[0];
  if (first && $(first)) $(first).focus();
}

// Live preview of the ad card
const preview = () => {
  const v = k => $(k).value.trim();
  $('p-role').textContent = v('role') || 'Your job title';
  $('p-company').textContent = v('company') || 'Your company';
  $('p-meta').textContent = `📍 ${v('location') || 'Location'} · ${v('workMode') || 'Work mode'}`;
  $('p-exp').textContent = `🧭 ${v('experience') || 'Experience'}${v('salary') ? ` · ${v('salary')}` : ''}`;
  $('p-desc').textContent = v('description') || 'A short description of the role.';
};
form.addEventListener('input', preview);

if (!AUTH_ENABLED) {
  show('bad', 'Job posting opens soon. Meanwhile, email hire@techinterviewroom.com with your opening.');
  submit.disabled = true;
}

form.addEventListener('submit', async e => {
  e.preventDefault();
  if (!AUTH_ENABLED) return;
  const data = Object.fromEntries(new FormData(form).entries());
  data.agree = $('agree').checked;
  if (!data.agree) return setErrors({ agree: 'Please confirm the opening is genuine.' });
  submit.disabled = true;
  submit.textContent = 'Submitting…';
  try {
    const res = await fetch(`${FUNCTIONS_URL}/submitJobAd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok && body.ok) {
      setErrors({});
      form.reset();
      preview();
      form.hidden = true;
      show('ok', 'Thank you! Your job ad was submitted for review. We will email you when it goes live.');
      return;
    }
    if (body.errors) setErrors(body.errors);
    show('bad', body.error || 'Please fix the highlighted fields.');
  } catch {
    show('bad', 'Could not reach the server. Check your connection and try again.');
  } finally {
    submit.disabled = !AUTH_ENABLED;
    submit.textContent = 'Submit for review';
  }
});
