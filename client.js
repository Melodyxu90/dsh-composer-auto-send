window.__ModuleLoader__.load({
  id: 'dsh-composer-auto-send',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'auto-send'
    const STORAGE_KEY = 'dsh.auto-send.enabled.v1'
    const SETTLE_MS = 450
    const NOTICE_MS = 1600

    const STRINGS = {
      zh: {
        label: '松手即发',
        'switch.aria': '松手即发：输入框自动发送开关',
        'hint.on': '松手即发：已开启。用语音输入法说话（豆包：按住 Command），松手后文字停稳约 0.45 秒会自动发送；普通键盘打字不会触发。点击关闭。',
        'hint.off': '松手即发：已关闭。点击开启。',
        'status.composing': '正在输入…',
        'status.settling': '即将发送…',
        'status.sent': '已提交',
        'status.blocked': '未发送：输入框正忙',
        'status.failed': '未发送：提交失败',
      },
      en: {
        label: 'Release to send',
        'switch.aria': 'Release to send: automatic composer submission switch',
        'hint.on': 'Release to send is on. Dictate in the composer with a voice input method (Doubao: hold Command); about 0.45 s after you release and the text settles, the draft is sent. Ordinary keyboard typing will not trigger it. Click to turn off.',
        'hint.off': 'Release to send is off. Click to turn on.',
        'status.composing': 'Composing…',
        'status.settling': 'Sending soon…',
        'status.sent': 'Submitted',
        'status.blocked': 'Not sent: composer busy',
        'status.failed': 'Not sent: submit failed',
      },
    }

    const STATUS_TONE = {
      composing: 'active',
      settling: 'active',
      sent: 'ok',
      blocked: 'error',
      failed: 'error',
    }

    const CSS = [
      '.das-wrap { display: inline-flex; align-items: center; gap: 2px; }',
      '.das-toggle { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 8px; border: 0; border-radius: 999px; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; line-height: 16px; white-space: nowrap; cursor: pointer; }',
      '.das-toggle:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }',
      '.das-toggle:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }',
      '.das-dot { box-sizing: border-box; width: 7px; height: 7px; flex: none; border: 1.5px solid currentColor; border-radius: 50%; background: transparent; opacity: .6; }',
      '.das-toggle[aria-checked="true"] .das-dot { border-color: var(--dsw-alias-state-success-primary, currentColor); background: var(--dsw-alias-state-success-primary, currentColor); opacity: 1; }',
      '.das-toggle[data-status="composing"] .das-dot, .das-toggle[data-status="settling"] .das-dot { animation: das-pulse .9s ease-in-out infinite; }',
      '@keyframes das-pulse { 0%, 100% { opacity: .35; } 50% { opacity: 1; } }',
      '@media (prefers-reduced-motion: reduce) { .das-toggle[data-status="composing"] .das-dot, .das-toggle[data-status="settling"] .das-dot { animation: none; opacity: 1; } }',
      '.das-status { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); white-space: nowrap; max-width: 160px; overflow: hidden; text-overflow: ellipsis; }',
      '.das-status:empty { display: none; }',
      '.das-status[data-tone="active"] { color: var(--dsw-alias-brand-primary); }',
      '.das-status[data-tone="ok"] { color: var(--dsw-alias-state-success-primary); }',
      '.das-status[data-tone="error"] { color: var(--dsw-alias-state-error-primary); }',
      '.das-status[data-tone="warn"] { color: var(--dsw-alias-state-warn-primary); }',
    ].join('\n')

    function readEnabled() {
      try {
        return window.localStorage.getItem(STORAGE_KEY) !== '0'
      } catch (error) {
        return true
      }
    }

    function writeEnabled(value) {
      try {
        window.localStorage.setItem(STORAGE_KEY, value ? '1' : '0')
      } catch (error) {}
    }

    function isModifierKey(event) {
      const key = event.key
      return key === 'Meta' || key === 'OS' || key === 'Shift' || key === 'Control' ||
        key === 'Alt' || key === 'AltGraph' || key === 'CapsLock'
    }

    function AutoSend(props) {
      const t = typeof props.t === 'function' ? props.t : function (key) { return STRINGS.zh[key] || key }
      const input = props.useInput(function (state) { return state })
      const [enabled, setEnabled] = React.useState(readEnabled)
      const [status, setStatus] = React.useState('idle')

      const inputRef = React.useRef(input)
      const actionsRef = React.useRef(props.inputActions)
      const enabledRef = React.useRef(enabled)
      const compositionRef = React.useRef(null)
      const pendingRef = React.useRef(null)
      const lastTypingKeyAtRef = React.useRef(0)
      const previousDraftRef = React.useRef(input.draft)
      const noticeTimerRef = React.useRef(0)

      inputRef.current = input
      actionsRef.current = props.inputActions
      enabledRef.current = enabled

      function clearNotice() {
        if (noticeTimerRef.current) {
          window.clearTimeout(noticeTimerRef.current)
          noticeTimerRef.current = 0
        }
      }

      function showNotice(next) {
        clearNotice()
        setStatus(next)
        noticeTimerRef.current = window.setTimeout(function () {
          noticeTimerRef.current = 0
          setStatus(function (current) { return current === next ? 'idle' : current })
        }, NOTICE_MS)
      }

      function clearPending() {
        const pending = pendingRef.current
        if (!pending) return
        pendingRef.current = null
        if (pending.settleTimer) window.clearTimeout(pending.settleTimer)
        pending.settleTimer = 0
      }

      function scheduleSettle(pending) {
        if (pending.settleTimer) window.clearTimeout(pending.settleTimer)
        pending.settleTimer = window.setTimeout(function () {
          pending.settleTimer = 0
          settleAndSend(pending)
        }, SETTLE_MS)
      }

      function settleAndSend(pending) {
        if (pendingRef.current !== pending) return
        if (!enabledRef.current) {
          clearPending()
          setStatus('idle')
          return
        }
        const state = inputRef.current
        if (!state || state.phase !== 'plain') {
          clearPending()
          showNotice('blocked')
          return
        }
        if (!pending.hasFreshText || !state.draft.trim() || state.draft === pending.baseDraft) {
          clearPending()
          setStatus('idle')
          return
        }

        pendingRef.current = null
        pending.settleTimer = 0
        try {
          if (!actionsRef.current || typeof actionsRef.current.submit !== 'function') {
            showNotice('failed')
            return
          }
          actionsRef.current.submit()
          lastTypingKeyAtRef.current = 0
        } catch (error) {
          showNotice('failed')
          return
        }
        showNotice('sent')
      }

      function finishComposition(comp) {
        const state = inputRef.current
        const changed = Boolean(state) && state.draft !== comp.baseDraft
        if (!enabledRef.current || comp.typed || !changed || !state || !state.draft.trim()) {
          setStatus('idle')
          return
        }
        const pending = {
          baseDraft: comp.baseDraft,
          lastDraft: state.draft,
          hasFreshText: true,
          settleTimer: 0,
        }
        pendingRef.current = pending
        setStatus('settling')
        scheduleSettle(pending)
      }

      function handleDraftChange(draft) {
        if (!enabledRef.current) return
        const pending = pendingRef.current
        if (!pending || draft === pending.lastDraft) return
        pending.lastDraft = draft
        if (draft.trim() !== '' && draft !== pending.baseDraft) {
          pending.hasFreshText = true
          setStatus('settling')
          scheduleSettle(pending)
        }
      }

      function onToggle() {
        const next = !enabledRef.current
        writeEnabled(next)
        enabledRef.current = next
        clearPending()
        compositionRef.current = null
        clearNotice()
        setStatus('idle')
        setEnabled(next)
      }

      React.useEffect(function () {
        try {
          window.localStorage.removeItem('dsh.auto-send.debug.v1')
        } catch (error) {}
      }, [])

      React.useEffect(function () {
        const draft = input.draft
        if (draft === previousDraftRef.current) return
        previousDraftRef.current = draft
        handleDraftChange(draft)
      }, [input.draft])

      React.useEffect(function () {
        if (!enabled) {
          clearPending()
          compositionRef.current = null
          clearNotice()
          setStatus('idle')
          return
        }

        function onKeyDown(event) {
          if (!enabledRef.current) return
          if (!isModifierKey(event)) {
            lastTypingKeyAtRef.current = Date.now()
            if (compositionRef.current && !compositionRef.current.typed) {
              compositionRef.current.typed = true
              setStatus(function (current) { return current === 'composing' ? 'idle' : current })
            }
          }
          if (pendingRef.current) {
            clearPending()
            setStatus('idle')
          }
        }

        function onPointerDown() {
          if (compositionRef.current) compositionRef.current.typed = true
          if (pendingRef.current) {
            clearPending()
            setStatus('idle')
          }
        }

        function onWindowBlur() {
          compositionRef.current = null
          clearPending()
          clearNotice()
          setStatus('idle')
        }

        function onVisibilityChange() {
          if (document.hidden) onWindowBlur()
        }

        function onCompositionStart() {
          if (!enabledRef.current) return
          const now = Date.now()
          clearPending()
          clearNotice()
          const typed = now - lastTypingKeyAtRef.current < 150
          compositionRef.current = {
            baseDraft: inputRef.current ? inputRef.current.draft : '',
            startedAt: now,
            typed: typed,
          }
          setStatus(typed ? 'idle' : 'composing')
        }

        function onCompositionEnd() {
          const comp = compositionRef.current
          compositionRef.current = null
          if (!enabledRef.current || !comp) return
          finishComposition(comp)
        }

        window.addEventListener('keydown', onKeyDown, true)
        window.addEventListener('pointerdown', onPointerDown, true)
        window.addEventListener('blur', onWindowBlur)
        window.addEventListener('compositionstart', onCompositionStart, true)
        window.addEventListener('compositionend', onCompositionEnd, true)
        document.addEventListener('visibilitychange', onVisibilityChange)

        return function () {
          window.removeEventListener('keydown', onKeyDown, true)
          window.removeEventListener('pointerdown', onPointerDown, true)
          window.removeEventListener('blur', onWindowBlur)
          window.removeEventListener('compositionstart', onCompositionStart, true)
          window.removeEventListener('compositionend', onCompositionEnd, true)
          document.removeEventListener('visibilitychange', onVisibilityChange)
          clearPending()
          compositionRef.current = null
          clearNotice()
        }
      }, [enabled])

      const hint = t(enabled ? 'hint.on' : 'hint.off')
      const statusText = status === 'idle' ? '' : t('status.' + status)

      return h(
        React.Fragment,
        null,
        h('style', { key: 'style' }, CSS),
        h(
          'span',
          { className: 'das-wrap', key: 'wrap' },
          h(
            'button',
            {
              type: 'button',
              role: 'switch',
              'aria-checked': enabled,
              'aria-label': t('switch.aria'),
              'data-status': status,
              title: hint,
              className: 'das-toggle',
              onClick: onToggle,
              onMouseDown: function (event) { event.preventDefault() },
            },
            h('span', { className: 'das-dot', 'aria-hidden': true }),
            h('span', null, t('label'))
          ),
          h(
            'span',
            {
              className: 'das-status',
              role: 'status',
              'aria-live': 'polite',
              'aria-atomic': true,
              'data-tone': STATUS_TONE[status] || 'none',
            },
            statusText
          )
        )
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(function () { return ctx.locale.register(NS, STRINGS) }, 'auto-send: locale')
        ctx.slots.inject('conversation.input.right', function () {
          return ctx.slots.register({
            name: 'conversation.input.right',
            id: 'auto-send',
            order: 40,
            locale: NS,
          }, AutoSend)
        })
      },
    }
  },
})
