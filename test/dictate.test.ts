import { beforeEach, describe, expect, it } from 'vitest';
import { insertFocused } from '../src/chrome/dictate';

beforeEach(() => {
  document.body.innerHTML = '';
  history.replaceState(null, '', '/orders/new');
});

describe('insert into the focused field', () => {
  it('types at the caret and fires input, without submitting', () => {
    document.body.innerHTML = '<form><input id="a" value="Hello "><button>Send</button></form>';
    const a = document.getElementById('a') as HTMLInputElement;
    let submitted = false;
    let inputs = 0;
    document.querySelector('form')!.addEventListener('submit', () => (submitted = true));
    a.addEventListener('input', () => inputs++);
    a.focus();
    a.setSelectionRange(6, 6);
    expect(insertFocused('world')).toBe('ok');
    expect(a.value).toBe('Hello world');
    expect(inputs).toBe(1);
    expect(submitted).toBe(false);
  });

  it('replaces the selection in a textarea', () => {
    document.body.innerHTML = '<textarea id="t">one two</textarea>';
    const el = document.getElementById('t') as HTMLTextAreaElement;
    el.focus();
    el.setSelectionRange(4, 7);
    expect(insertFocused('three')).toBe('ok');
    expect(el.value).toBe('one three');
  });

  it('needs a focused field', () => {
    document.body.innerHTML = '<p>text</p>';
    expect(insertFocused('x')).toBe('none');
    document.body.innerHTML = '<input id="c" type="checkbox">';
    (document.getElementById('c') as HTMLInputElement).focus();
    expect(insertFocused('x')).toBe('none');
  });

  it('refuses card and code fields and sign-in pages', () => {
    document.body.innerHTML = '<input id="cc" autocomplete="cc-number">';
    (document.getElementById('cc') as HTMLInputElement).focus();
    expect(insertFocused('4111')).toBe('private');
    document.body.innerHTML = '<input id="u"><input type="password">';
    (document.getElementById('u') as HTMLInputElement).focus();
    expect(insertFocused('me')).toBe('signin');
    document.body.innerHTML = '<input id="u">';
    history.replaceState(null, '', '/login');
    (document.getElementById('u') as HTMLInputElement).focus();
    expect(insertFocused('me')).toBe('signin');
  });
});
