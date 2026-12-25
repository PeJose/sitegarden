import assert from 'node:assert/strict'
import { test } from 'node:test'
import { without } from './prefs'

test('an address that says another look or theme than the chosen one loses that word, and nothing else', () => {
  const at = (q: string, scheme: 'light' | 'night', style: 'fun' | 'boring') => without(`https://sg.example/settings/general${q}`, { scheme, style }).replace('https://sg.example/settings/general', '')
  assert.deepEqual([at('?style=boring&still=1', 'light', 'fun'), at('?style=boring&still=1', 'light', 'boring'), at('?theme=night&select=a', 'light', 'boring'), at('?theme=night', 'night', 'fun'), at('', 'night', 'fun')], ['?still=1', '?style=boring&still=1', '?select=a', '?theme=night', ''])
})
