/**
 * Screenshot harness for dsh-write-gate (dev-only, never shipped).
 *
 * It loads the *built* browser bundle (`/lib/client.js`) the way DSH does — a
 * `window.__ModuleLoader__` that resolves the platform modules from the React 18 UMD
 * globals — then drives the real `apply(ctx)` with a fake Cordis context and mounts the
 * components `apply()` registered:
 *
 *   - `sidebar.right.pane.tab`          → TabBody       (the audit tab body)
 *   - `conversation.approval.detail`    → ApprovalDetail (the card's diff slot)
 *
 * Data arrives through the same `ctx.remote.writeGate` face production calls (`audit`
 * / `detail`); see `fixtures.js`. Neither the tab nor the diff is re-implemented here —
 * this file only draws the surrounding DSH chrome.
 *
 * `?scene=approval|patch|audit|overview` picks the fixture state, `?lang=en|zh` the
 * locale. Readiness is signalled through `body[data-ready]`; a failure through
 * `body[data-error]`.
 */
(function () {
  'use strict'

  var ID = '@jiyr0119/dsh-write-gate'
  /** Tab identity the plugin registers its slots under (stable across renders). */
  var TAB_ID = 'write-gate-audit'
  var F = window.__FIXTURES
  var params = new URLSearchParams(location.search)
  var scene = params.get('scene') || 'approval'
  /** The `config` scene draws the Plugins detail page instead of the chat shell. */
  var SCENE_CONFIG = scene === 'config'
  var lang = params.get('lang') === 'zh' ? 'zh' : 'en'
  document.body.dataset.scene = scene
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'

  /** Chrome copy. The plugin's own strings come from its locale dictionaries. */
  var COPY = {
    en: {
      sessionLog: 'Session log',
      model: 'DeepSeek',
      tabTitle: 'Write gate',
      plugins: 'Plugins',
      rowDesc: 'Ask before write / edit / apply_patch. File writes stay behind one approval card.',
      userMsg: 'Sessions still live 30 days and nothing validates the signature. Make it 7 days and add <code>verifySession()</code> that checks both.',
      botMsg: '<p>It signs with an HMAC but never verifies it, so a forged token is accepted. I will add <code>verifySession()</code> next to <code>sessionAge()</code>: signature first, then TTL.</p>',
      toolChip: 'Read src/lib/auth.ts',
      done: 'done',
      waitingShort: 'waiting for approval',
      waiting: 'Waiting for approval',
      reject: 'Reject',
      allowOnce: 'Allow once',
      placeholder: 'Message DeepSeek…',
      hint: 'DeepSeek can make mistakes. Check important info.',
      send: 'Send',
    },
    zh: {
      sessionLog: '会话日志',
      model: 'DeepSeek',
      tabTitle: '写入闸门',
      plugins: '插件',
      rowDesc: '在 write / edit / apply_patch 执行前询问一次,文件写入都停在一张审批卡片后面。',
      userMsg: '会话还是写死 30 天,而且签名根本没校验。改成 7 天,再加一个 <code>verifySession()</code>,签名和过期都要查。',
      botMsg: '<p>现在的实现签了 HMAC 却从不校验,伪造的 token 会被直接放行。我在 <code>sessionAge()</code> 旁边补 <code>verifySession()</code>:先验签名,再看有效期。</p>',
      toolChip: '读取 src/lib/auth.ts',
      done: '完成',
      waitingShort: '等待批准',
      waiting: '等待批准',
      reject: '拒绝',
      allowOnce: '本次允许',
      placeholder: '向 DeepSeek 提问…',
      hint: 'DeepSeek 可能会犯错,请核查重要信息。',
      send: '发送',
    },
  }
  var copy = COPY[lang]

  var diagnostics = { errors: [], requiredModules: [] }

  window.addEventListener('error', function (event) {
    diagnostics.errors.push(String((event.error && event.error.stack) || event.message))
  })
  window.addEventListener('unhandledrejection', function (event) {
    diagnostics.errors.push('unhandledrejection: ' + String(event.reason))
  })

  // ------------------------------------------------------------------
  // `__ModuleLoader__` + `react/jsx-runtime` shim
  // ------------------------------------------------------------------

  /** The UMD React build ships no JSX runtime; this is the minimal one DSH provides. */
  var jsxRuntime = (function () {
    function jsxImpl(type, props, key) {
      var config = {}
      if (props !== null && props !== undefined) {
        for (var name in props) {
          if (name === 'key') continue
          config[name] = props[name]
        }
      }
      if (key !== undefined) config.key = key
      return window.React.createElement(type, config)
    }
    return { Fragment: window.React.Fragment, jsx: jsxImpl, jsxs: jsxImpl, jsxDEV: jsxImpl }
  })()

  var bundles = new Map()

  window.__ModuleLoader__ = {
    load: function (entry) {
      var exports = entry.factory(function require(name) {
        diagnostics.requiredModules.push(name)
        if (name === 'react') return window.React
        if (name === 'react/jsx-runtime') return jsxRuntime
        throw new Error('harness: platform module is not shimmed: ' + name)
      })
      bundles.set(entry.id, exports)
    },
  }

  var script = document.createElement('script')
  script.src = '/lib/client.js'
  script.async = false
  script.onload = function () {
    boot().catch(fail)
  }
  script.onerror = function () {
    fail(new Error('could not load /lib/client.js (did you run `npm run build`?)'))
  }
  document.head.appendChild(script)

  function fail(error) {
    var message = String((error && error.stack) || error)
    diagnostics.errors.push(message)
    document.body.dataset.error = message
    console.error('[harness]', error)
  }

  // ------------------------------------------------------------------
  // Fake Cordis context
  // ------------------------------------------------------------------

  /** Locale service stand-in: the plugin registers its dictionaries, we bind one. */
  function makeLocale() {
    var dicts = {}
    return {
      register: function (_ns, id, dict) {
        dicts[id] = dict
        return function () {}
      },
      bind: function () {
        return function (key) {
          var dict = dicts[lang] || dicts.en || {}
          return Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : key
        }
      },
    }
  }

  /** `ctx.remote` with the `writeGate` face the two components read. */
  function makeRemote() {
    return {
      $mount: function () {
        return Promise.resolve(async function () {})
      },
      writeGate: {
        audit: function () {
          return Promise.resolve({ ok: true, value: { entries: F.audit.entries } })
        },
        status: function () {
          return Promise.resolve({
            ok: true,
            value: {
              enabled: true,
              tools: ['write', 'edit', 'apply_patch'],
              allowPaths: [],
              previewChars: 400,
              detailChars: 4000,
              rememberApprovals: true,
              policy: 'ask',
              canPrompt: true,
              grants: [{ tool: 'edit', path: 'src/lib/auth.ts' }],
            },
          })
        },
        revoke: function () {
          return Promise.resolve({ ok: true, value: { removed: true, grants: [] } })
        },
        detail: function (request) {
          var payload = F.details[request.callId]
          if (payload === undefined) {
            return Promise.resolve({
              ok: false,
              error: { code: 'write-gate/not-found', message: 'no preview for ' + String(request.callId) },
            })
          }
          return Promise.resolve({ ok: true, value: payload })
        },
      },
    }
  }

  /** `configForms` stand-in: one ready, writable namespace with the row's current values. */
  function makeConfigForm() {
    var snapshot = {
      status: 'ready',
      value: {
        enabled: true,
        tools: ['write', 'edit', 'apply_patch'],
        allowPaths: [],
        previewChars: 400,
        detailChars: 4000,
        rememberApprovals: true,
      },
      writable: true,
      revision: 7,
    }
    var listeners = []
    return {
      getSnapshot: function () {
        return snapshot
      },
      subscribe: function (listener) {
        listeners.push(listener)
        return function () {}
      },
      set: function (name, value) {
        var next = {}
        Object.keys(snapshot.value).forEach(function (key) {
          next[key] = snapshot.value[key]
        })
        next[name] = value
        snapshot = {
          status: 'ready',
          value: next,
          writable: true,
          revision: snapshot.revision + 1,
        }
        listeners.forEach(function (listener) {
          listener()
        })
        return Promise.resolve(true)
      },
    }
  }

  var services_configForm = null

  function createServices(registered) {
    services_configForm = makeConfigForm()
    var slots = {
      inject: function (_name, callback) {
        callback()
        return function () {}
      },
      register: function (options, component) {
        registered.push({ options: options, component: component })
        return function () {}
      },
    }
    return {
      slots: slots,
      locale: makeLocale(),
      sidebarRightTabs: {
        register: function () {
          return function () {}
        },
      },
      remote: makeRemote(),
      configForms: {
        get: function () {
          return services_configForm
        },
        whileServed: function (namespaces, register) {
          var off = register(new Set(namespaces))
          return typeof off === 'function' ? off : function () {}
        },
      },
      uiSession: {
        adapter: {
          current: {
            getSnapshot: function () {
              return { key: F.sessionId }
            },
            subscribe: function () {
              return function () {}
            },
          },
        },
      },
    }
  }

  function createContext(services, injections) {
    var scope = new Proxy(
      {},
      {
        get: function (_target, key) {
          if (key === 'get') {
            return function (name) {
              return services[name]
            }
          }
          if (key === 'effect') {
            return function (callback) {
              callback()
            }
          }
          if (key === 'inject') {
            return function (deps, callback) {
              injections.push(deps)
              return callback(scope)
            }
          }
          return services[String(key)]
        },
      },
    )
    return scope
  }

  // ------------------------------------------------------------------
  // Mock chrome
  // ------------------------------------------------------------------

  function el(tag, className, html) {
    var node = document.createElement(tag)
    if (className !== undefined) node.className = className
    if (html !== undefined) node.innerHTML = html
    return node
  }

  /** Fill the static chrome with the selected locale. */
  function paintChrome() {
    var nodes = document.querySelectorAll('[data-i18n]')
    for (var index = 0; index < nodes.length; index++) {
      var node = nodes[index]
      var key = node.dataset.i18n
      if (copy[key] !== undefined) node.textContent = copy[key]
    }
    document.getElementById('msg-user').innerHTML = copy.userMsg
    document.getElementById('msg-bot').innerHTML = copy.botMsg
  }

  /** Show the call the model is blocked on above the approval card. */
  function paintPendingCall() {
    var chip = document.getElementById('pending-chip')
    var sceneData = F.scenes[scene]
    if (sceneData === null || sceneData === undefined) {
      chip.hidden = true
      return
    }
    document.getElementById('pending-call').textContent = sceneData.pending
    chip.hidden = false
  }

  /**
   * Build the composer area: the plain input card, or the approval takeover that hosts
   * the plugin's detail slot.
   * @returns {HTMLElement|null} the detail mount, when the scene has an approval card.
   */
  function buildComposer() {
    var host = document.getElementById('composer-host')
    var sceneData = F.scenes[scene]
    if (sceneData === null || sceneData === undefined) {
      host.innerHTML =
        '<div class="composer-card">' +
        '<textarea rows="2" readonly placeholder="' + copy.placeholder + '"></textarea>' +
        '<div class="composer-foot"><span class="spacer"></span>' +
        '<button class="send" type="button">' + copy.send + '</button></div>' +
        '</div>' +
        '<div class="composer-hint">' + copy.hint + '</div>'
      return null
    }

    var card = el('div', 'approval-card')
    card.setAttribute('role', 'group')
    card.setAttribute('aria-label', copy.waiting)
    card.innerHTML =
      '<div class="approval-strip"><span class="approval-dot" aria-hidden="true"></span>' + copy.waiting + '</div>' +
      '<div class="approval-body">' +
      '<div class="approval-headline">' + (sceneData.summary ? sceneData.summary[lang] : sceneData.reason) + '</div>' +
      (sceneData.preview ? '<pre class="approval-preview">' + sceneData.preview + '</pre>' : '') +
      '<div id="detail-host"></div>' +
      '</div>' +
      '<div class="approval-actions">' +
      '<button class="btn btn-outline" type="button">' + copy.reject + '</button>' +
      '<button class="btn btn-primary" type="button">' + copy.allowOnce + '</button>' +
      '</div>'
    host.appendChild(card)
    return card.querySelector('#detail-host')
  }

  // ------------------------------------------------------------------
  // Boot
  // ------------------------------------------------------------------

  async function boot() {
    var exports = bundles.get(ID)
    if (exports === undefined) throw new Error('the client bundle registered under ' + ID + ' was not found')

    var required = Array.from(new Set(diagnostics.requiredModules)).sort()
    if (required.join(',') !== 'react,react/jsx-runtime') {
      throw new Error('unexpected platform module set required by the bundle: ' + required.join(', '))
    }

    paintChrome()
    paintPendingCall()
    var detailHost = buildComposer()

    // 1. Real apply() against the fake context.
    var registered = []
    var injections = []
    var services = createServices(registered)
    exports.apply(createContext(services, injections))

    var componentOf = function (name, key) {
      for (var index = 0; index < registered.length; index++) {
        var entry = registered[index]
        var entryKey = entry.options.key !== undefined ? entry.options.key : entry.options.id
        if (entry.options.name === name && entryKey === key) return entry.component
      }
      return undefined
    }

    var TabBody = componentOf('sidebar.right.pane.tab', TAB_ID)
    var ApprovalDetail = componentOf('conversation.approval.detail', TAB_ID)
    if (TabBody === undefined || ApprovalDetail === undefined) {
      throw new Error(
        'expected slots missing; registered = ' +
          registered
            .map(function (entry) {
              return entry.options.name + ':' + (entry.options.key || entry.options.id)
            })
            .join(', '),
      )
    }

    // 2. Mount the real components.
    var React = window.React
    window.ReactDOM.createRoot(document.getElementById('panel-host')).render(
      React.createElement(TabBody, {
        sessionId: F.sessionId,
        useTabInfo: function () {
          return { tab: { title: copy.tabTitle } }
        },
      }),
    )
    if (detailHost !== null) {
      window.ReactDOM.createRoot(detailHost).render(React.createElement(ApprovalDetail, { callId: F.scenes[scene].callId }))
    }

    if (SCENE_CONFIG) {
      var ConfigPanel = componentOf('plugins.row.config', ID + '#write-gate')
      if (ConfigPanel === undefined) throw new Error('the row configuration page did not register')
      document.querySelector('.shell').hidden = true
      document.getElementById('plugin-page').hidden = false
      window.ReactDOM.createRoot(document.getElementById('config-host')).render(
        React.createElement(ConfigPanel, { view: 'page' }),
      )
    }

    // 3. Wait for the (deterministic) async data, then settle.
    await waitScene()
    await settle()
    if (document.fonts && document.fonts.ready) await document.fonts.ready
    await nextFrame()
    await nextFrame()

    if (diagnostics.errors.length > 0) {
      throw new Error('runtime errors during render: ' + diagnostics.errors.join('\n'))
    }

    // 4. Public API for capture.mjs.
    window.__harness = {
      scene: scene,
      lang: lang,
      requiredModules: required,
      injections: injections,
      auditRows: function () {
        return document.querySelectorAll('#panel-host li').length
      },
      hunkHeaders: function () {
        return Array.from(document.querySelectorAll('#detail-host .wg-hunkhead')).map(function (button) {
          return button.textContent
        })
      },
      detailLineRows: function () {
        return document.querySelectorAll('#detail-host .wg-line').length
      },
      configInputs: function () {
        return document.querySelectorAll('#config-host input').length
      },
      detailText: function () {
        var host = document.getElementById('detail-host')
        return host === null ? '' : host.textContent || ''
      },
    }

    document.body.dataset.ready = 'true'
    console.log('[harness] ready · scene=' + scene + ' · lang=' + lang + ' · platform modules=' + required.join(','))
  }

  // ------------------------------------------------------------------
  // Readiness helpers
  // ------------------------------------------------------------------

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms)
    })
  }

  function nextFrame() {
    return new Promise(function (resolve) {
      requestAnimationFrame(function () {
        resolve()
      })
    })
  }

  async function waitUntil(predicate, label, timeout) {
    var limit = timeout === undefined ? 12000 : timeout
    var started = performance.now()
    while (performance.now() - started < limit) {
      if (predicate()) return
      await sleep(25)
    }
    throw new Error('timed out waiting for ' + label)
  }

  /** Resolve once the mounted surfaces have been quiet for a while (data settled). */
  async function settle() {
    var root = document.getElementById('app')
    var lastMutation = performance.now()
    var observer = new MutationObserver(function () {
      lastMutation = performance.now()
    })
    observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true })
    await sleep(120)
    var deadline = performance.now() + 8000
    while (performance.now() < deadline) {
      if (performance.now() - lastMutation > 220) break
      await sleep(40)
    }
    observer.disconnect()
  }

  async function waitScene() {
    // The audit tab always lists the whole session, so every scene waits for it.
    await waitUntil(function () {
      return document.querySelectorAll('#panel-host li').length === F.audit.entries.length
    }, 'audit rows')
    if (document.getElementById('detail-host') === null) return
    await waitUntil(function () {
      return document.querySelectorAll('#detail-host .wg-hunkhead').length >= 1
    }, 'diff hunks')
    var expected = F.details[F.scenes[scene].callId].hunks
    var expectedLines = expected.reduce(function (total, hunk) {
      return total + hunk.lines.length
    }, 0)
    var actual = document.querySelectorAll('#detail-host .wg-line').length
    if (actual !== expectedLines) {
      throw new Error('detail slot rendered ' + actual + ' line rows, expected ' + expectedLines)
    }
  }
})()
