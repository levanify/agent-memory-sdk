import { api } from '../api.js';
import { h } from '../dom.js';

export function signIn(onSignedIn) {
  const key = h('input', {
    id: 'key', name: 'key', type: 'password', required: true, autocomplete: 'current-password',
    autocapitalize: 'off', spellcheck: 'false', 'aria-describedby': 'key-hint key-error',
  });
  const error = h('p', { id: 'key-error', class: 'field-error', role: 'alert' });
  const button = h('button', { type: 'submit', class: 'button primary' }, 'Sign in');
  const submit = async (event) => {
    event.preventDefault();
    error.textContent = '';
    button.disabled = true;
    try {
      await api.login(key.value.trim());
      onSignedIn();
    } catch (e) {
      error.textContent = e.code === 'unauthorized' ? 'That key was not accepted. Check that you copied all of it.' : e.message;
      button.disabled = false;
      key.select();
    }
  };
  return h('main', { class: 'alone' },
    h('h1', null, 'Agent memory'),
    h('p', { class: 'lede' }, 'See what your AI agents remember about you. Correct it, or erase it.'),
    h('form', { onsubmit: submit },
      h('label', { for: 'key' }, 'Owner key'),
      key, error,
      h('p', { id: 'key-hint', class: 'quiet' }, 'The key you got when this server was set up. Agent keys do not work here.'),
      button));
}
