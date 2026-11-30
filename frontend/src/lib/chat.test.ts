import { beforeEach, describe, expect, it } from 'vitest'

import {
  CHAT_MAX_LENGTH,
  chatProblem,
  clearConversationId,
  isFromSupport,
  loadConversationId,
  mergeMessages,
  normaliseMessage,
  saveConversationId,
  socketUrl,
  type ChatMessage,
} from '@/lib/chat'

const msg = (id: number, over: Partial<ChatMessage> = {}): ChatMessage => ({ id, senderRole: 'guest', text: `m${id}`, createdAt: '', ...over })

describe('normaliseMessage', () => {
  it('maps the API fields', () => {
    expect(normaliseMessage({ id: 4, sender_role: 'support_agent', text: 'Hi', created_at: '2026-11-20T10:00:00Z' })).toEqual({
      id: 4,
      senderRole: 'support_agent',
      text: 'Hi',
      createdAt: '2026-11-20T10:00:00Z',
    })
  })

  it('tells support messages from visitor messages', () => {
    expect(isFromSupport(msg(1, { senderRole: 'support_agent' }))).toBe(true)
    expect(isFromSupport(msg(2, { senderRole: 'guest' }))).toBe(false)
    expect(isFromSupport(msg(3, { senderRole: 'customer' }))).toBe(false)
  })
})

describe('mergeMessages', () => {
  it('keeps messages in id order and ignores duplicates', () => {
    const merged = mergeMessages([msg(1), msg(3)], [msg(2), msg(3)])
    expect(merged.map((m) => m.id)).toEqual([1, 2, 3])
  })

  it('does not change the original list', () => {
    const current = [msg(1)]
    mergeMessages(current, [msg(2)])
    expect(current).toHaveLength(1)
  })
})

describe('chatProblem', () => {
  it('rejects empty and whitespace-only text', () => {
    expect(chatProblem('')).toBeDefined()
    expect(chatProblem('  \n ')).toBeDefined()
  })

  it('accepts up to the limit and rejects more', () => {
    expect(chatProblem('Hello')).toBeUndefined()
    expect(chatProblem('x'.repeat(CHAT_MAX_LENGTH))).toBeUndefined()
    expect(chatProblem('x'.repeat(CHAT_MAX_LENGTH + 1))).toBeDefined()
  })
})

describe('socketUrl', () => {
  it('turns http into ws and adds the ticket', () => {
    expect(socketUrl('/ws/support/abc/', 't 1', { origin: 'http://localhost:5173' })).toBe('ws://localhost:5173/ws/support/abc/?ticket=t+1')
  })

  it('turns https into wss', () => {
    expect(socketUrl('/ws/support/abc/', 'tk', { origin: 'https://shop.example' })).toBe('wss://shop.example/ws/support/abc/?ticket=tk')
  })

  it('uses the API host when one is configured', () => {
    expect(socketUrl('/ws/support/abc/', 'tk', { apiBase: 'https://api.example' })).toBe('wss://api.example/ws/support/abc/?ticket=tk')
  })
})

describe('remembered conversation', () => {
  beforeEach(() => localStorage.clear())

  it('is stored separately for guests and users', () => {
    saveConversationId('guest', 'g-1')
    saveConversationId('user:7', 'u-7')
    expect(loadConversationId('guest')).toBe('g-1')
    expect(loadConversationId('user:7')).toBe('u-7')
  })

  it('can be forgotten without touching the others', () => {
    saveConversationId('guest', 'g-1')
    saveConversationId('user:7', 'u-7')
    clearConversationId('guest')
    expect(loadConversationId('guest')).toBeUndefined()
    expect(loadConversationId('user:7')).toBe('u-7')
  })

  it('survives broken storage content', () => {
    localStorage.setItem('brewnook-chat', '{not json')
    expect(loadConversationId('guest')).toBeUndefined()
  })
})
