/* AI 整理书签：读取弹窗写入的待整理队列，调用「笔记站免费 AI」或「自定义 OpenAI 兼容 API」生成简介与标签。
 * 结果按规范化网址缓存在 chrome.storage.local 的 pintreeAiData，弹窗导出时自动合并。
 */
(function () {
	'use strict';

	var AI_KEY = 'pintreeAiData';
	var AI_QUEUE_KEY = 'pintreeAiQueue';
	var AI_AUTH_KEY = 'pintreeAiAuth';
	var AI_CUSTOM_KEY = 'pintreeAiCustom';
	var AI_MODE_KEY = 'pintreeAiMode';
	var DEFAULT_BASE = 'https://notes-4fi.pages.dev';
	var BATCH = 12;          // 每次请求整理多少条书签
	var CONCURRENCY = 3;     // 并发请求数
	var MAX_TAGS = 4;
	var MAX_DESC = 120;

	var $ = function (id) { return document.getElementById(id); };
	var els = {
		base: $('aiBase'), name: $('aiName'), key: $('aiKey'),
		loginBtn: $('loginBtn'), logoutBtn: $('logoutBtn'), authBadge: $('authBadge'), authStatus: $('authStatus'),
		modeSeg: $('modeSeg'), notesPane: $('notesPane'), customPane: $('customPane'),
		custBase: $('custBase'), custModel: $('custModel'), custKey: $('custKey'),
		customSaveBtn: $('customSaveBtn'), customStatus: $('customStatus'),
		queueBadge: $('queueBadge'), stTotal: $('stTotal'), stDesc: $('stDesc'), stTags: $('stTags'), stTodo: $('stTodo'),
		startBtn: $('startBtn'), stopBtn: $('stopBtn'), reloadBtn: $('reloadBtn'), runStatus: $('runStatus'),
		progressBar: $('progressBar'), progressText: $('progressText'), log: $('log')
	};

	var state = {
		mode: 'notes',       // notes = 笔记站免费 AI；custom = 自定义 OpenAI 兼容 API
		auth: { base: DEFAULT_BASE, token: '', name: '', vip: false, uid: '' },
		custom: { base: '', model: '', key: '' },
		data: {},
		queue: [],
		running: false,
		stop: false,
		saving: null,
		saveTimer: null,
		providers: [],
		provider: '',
		stats: { batches: 0, doneBatches: 0, addedDesc: 0, addedTags: 0, failed: 0 }
	};

	function trimStr(s) { return (s == null ? '' : String(s)).trim(); }

	/* ---------- 存储 ---------- */
	function storageGet(keys) {
		return new Promise(function (resolve) {
			try {
				chrome.storage.local.get(keys, function (res) { resolve(res || {}); });
			} catch (e) { resolve({}); }
		});
	}
	function storageSet(obj) {
		return new Promise(function (resolve) {
			try {
				chrome.storage.local.set(obj, function () {
					if (chrome.runtime && chrome.runtime.lastError) console.warn(chrome.runtime.lastError.message);
					resolve();
				});
			} catch (e) { resolve(); }
		});
	}

	/* ---------- 网址规范化（与 popup.js 保持一致） ---------- */
	function urlKey(raw) {
		var s = trimStr(raw);
		if (!s) return '';
		try {
			var u = new URL(s);
			if (u.protocol !== 'http:' && u.protocol !== 'https:') return s;
			var host = u.hostname.toLowerCase();
			var path = u.pathname.replace(/\/+$/, '');
			return u.protocol + '//' + host + path + (u.search || '');
		} catch (e) { return s; }
	}

	/* ---------- 日志 ---------- */
	function log(msg, cls) {
		var time = new Date().toTimeString().slice(0, 8);
		var div = document.createElement('div');
		if (cls) div.className = cls;
		div.textContent = '[' + time + '] ' + msg;
		els.log.appendChild(div);
		els.log.scrollTop = els.log.scrollHeight;
		while (els.log.childNodes.length > 300) els.log.removeChild(els.log.firstChild);
	}
	function setStatus(el, msg, isErr) {
		el.textContent = msg || '';
		el.className = 'status' + (isErr ? ' err' : '');
	}

	/* ---------- 登录 / 配置 ---------- */
	function normalizeBase(raw) {
		var s = trimStr(raw) || DEFAULT_BASE;
		if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
		return s.replace(/\/+$/, '');
	}

	function requestOriginPermission(base) {
		var origin;
		try { origin = new URL(base).origin + '/*'; } catch (e) { return Promise.resolve(false); }
		if (!chrome.permissions || !chrome.permissions.contains) return Promise.resolve(true);
		return new Promise(function (resolve) {
			chrome.permissions.contains({ origins: [origin] }, function (has) {
				if (has) { resolve(true); return; }
				try {
					chrome.permissions.request({ origins: [origin] }, function (granted) {
						resolve(!!granted && !(chrome.runtime && chrome.runtime.lastError));
					});
				} catch (e) { resolve(false); }
			});
		});
	}

	/* ---------- 自定义 API 配置 ---------- */
	function normalizeCustomBase(raw) {
		var s = trimStr(raw);
		if (!s) return '';
		if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
		return s.replace(/\/+$/, '');
	}
	function customEndpoint() {
		var base = normalizeCustomBase(state.custom.base);
		if (!base) return '';
		if (/\/chat\/completions$/i.test(base)) return base;
		return base + '/chat/completions';
	}
	function customConfigured() {
		var base = normalizeCustomBase(state.custom.base);
		var model = trimStr(state.custom.model);
		if (!base || !model) return false;
		try {
			var u = new URL(base);
			if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
		} catch (e) { return false; }
		return true;
	}
	function readCustomInputs() {
		state.custom.base = trimStr(els.custBase.value);
		state.custom.model = trimStr(els.custModel.value);
		state.custom.key = trimStr(els.custKey.value);
	}
	function fillCustomInputs() {
		els.custBase.value = state.custom.base || '';
		els.custModel.value = state.custom.model || '';
		els.custKey.value = state.custom.key || '';
	}
	function saveCustom() {
		return storageSet({ [AI_CUSTOM_KEY]: { base: state.custom.base, model: state.custom.model, key: state.custom.key } });
	}

	function renderAuth() {
		var a = state.auth;
		var isCustom = state.mode === 'custom';
		if (isCustom) {
			els.authBadge.textContent = customConfigured() ? ('自定义：' + trimStr(state.custom.model)) : '自定义 API 未配置';
			els.authBadge.className = 'badge ' + (customConfigured() ? 'on' : 'warn');
		} else if (a.token) {
			els.authBadge.textContent = '已登录：' + (a.name || '账号') + (a.vip ? ' · VIP 不限次' : ' · 普通账号');
			els.authBadge.className = 'badge on';
			if (!els.authStatus.textContent) setStatus(els.authStatus, '已保存登录状态（90 天内有效），可以直接开始生成。');
		} else {
			els.authBadge.textContent = '未登录（匿名每天 20 次）';
			els.authBadge.className = 'badge warn';
		}
		els.logoutBtn.hidden = !a.token || isCustom;
		els.base.value = a.base || DEFAULT_BASE;
		els.name.value = a.name || '';
		// 切换面板
		els.notesPane.hidden = isCustom;
		els.customPane.hidden = !isCustom;
		var btns = els.modeSeg.querySelectorAll('.seg-btn');
		for (var i = 0; i < btns.length; i++) {
			btns[i].classList.toggle('on', btns[i].getAttribute('data-mode') === state.mode);
		}
		if (isCustom && !els.customStatus.textContent) {
			setStatus(els.customStatus, customConfigured() ? '已保存自定义 API，可直接开始生成。' : '填写后点「保存并测试连接」。');
		}
		updateButtons();
	}

	function setMode(mode) {
		if (mode !== 'notes' && mode !== 'custom') return;
		if (state.running) { setStatus(els.runStatus, '正在生成中，请先停止再切换 AI 服务', true); return; }
		if (state.mode === 'custom') readCustomInputs();
		state.mode = mode;
		storageSet({ [AI_MODE_KEY]: mode });
		if (mode === 'custom') fillCustomInputs();
		renderAuth();
	}

	function login() {
		var base = normalizeBase(els.base.value);
		var name = trimStr(els.name.value);
		var key = els.key.value;
		if (!key) { setStatus(els.authStatus, '请先填写笔记站口令', true); return; }
		setStatus(els.authStatus, '正在登录…');
		els.loginBtn.disabled = true;
		requestOriginPermission(base).then(function (ok) {
			if (!ok) throw new Error('没有获得访问 ' + base + ' 的权限');
			return fetch(base + '/api/auth', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ name: name, key: key, create: false })
			});
		}).then(function (res) {
			return res.text().then(function (t) {
				var j = null;
				try { j = t ? JSON.parse(t) : null; } catch (e) {}
				if (!res.ok) throw new Error((j && j.error) || ('HTTP ' + res.status));
				if (!j || !j.token) throw new Error('登录接口没有返回 token');
				return j;
			});
		}).then(function (j) {
			state.auth = { base: base, token: j.token, name: j.name || name || '主人', vip: !!j.vip, uid: j.uid || '' };
			els.key.value = '';
			return storageSet({ [AI_AUTH_KEY]: state.auth });
		}).then(function () {
			els.loginBtn.disabled = false;
			renderAuth();
			setStatus(els.authStatus, '登录成功：' + (state.auth.name || '账号') + (state.auth.vip ? '（VIP 不限次）' : '（普通账号每天 80 次）'));
			if (state.mode === 'notes') loadProviders().catch(function () {});
		}, function (err) {
			els.loginBtn.disabled = false;
			setStatus(els.authStatus, '登录失败：' + (err && err.message ? err.message : err), true);
		});
	}

	/* ---------- 队列与统计 ---------- */
	function computePending() {
		return state.queue.filter(function (it) {
			var noDesc = !trimStr(it.desc);
			var noTags = !(Array.isArray(it.tags) && it.tags.length);
			return noDesc || noTags;
		});
	}

	function renderQueue() {
		var q = state.queue;
		var hasDesc = q.filter(function (x) { return !!trimStr(x.desc); }).length;
		var hasTags = q.filter(function (x) { return Array.isArray(x.tags) && x.tags.length; }).length;
		var pending = computePending();
		els.stTotal.textContent = String(q.length);
		els.stDesc.textContent = String(hasDesc);
		els.stTags.textContent = String(hasTags);
		els.stTodo.textContent = String(pending.length);
		if (!q.length) {
			els.queueBadge.textContent = '队列为空';
			els.queueBadge.className = 'badge warn';
		} else if (!pending.length) {
			els.queueBadge.textContent = '已全部整理完';
			els.queueBadge.className = 'badge on';
		} else {
			els.queueBadge.textContent = '还有 ' + pending.length + ' 条待整理';
			els.queueBadge.className = 'badge warn';
		}
		updateButtons();
	}

	function updateButtons() {
		var pending = computePending();
		els.startBtn.disabled = state.running || !pending.length;
		els.stopBtn.disabled = !state.running;
		els.reloadBtn.disabled = state.running;
		if (!state.running) {
			var p = pending.length;
			// 运行结束或其它按钮刷新状态时，统一更新按钮文案
			if (!els.startBtn.dataset.busy) els.startBtn.textContent = p ? '开始生成（' + p + ' 条）' : '没有需要生成的';
		}
	}

	function refreshQueueFromData() {
		state.queue = state.queue.map(function (it) {
			var cur = state.data[urlKey(it.url)];
			var out = { title: it.title, url: it.url, desc: it.desc || '', tags: Array.isArray(it.tags) ? it.tags.slice() : [] };
			if (cur) {
				if (!out.desc && cur.desc) out.desc = cur.desc;
				if (!out.tags.length && cur.tags && cur.tags.length) out.tags = cur.tags.slice();
			}
			return out;
		});
	}

	/* ---------- 上游接口 ---------- */
	function apiHeaders() {
		var h = { 'Content-Type': 'application/json' };
		if (state.auth.token) h['Authorization'] = 'Bearer ' + state.auth.token;
		return h;
	}

	function loadProviders() {
		var base = state.auth.base || DEFAULT_BASE;
		return fetch(base + '/api/ai', { headers: apiHeaders() }).then(function (res) {
			return res.json().then(function (j) {
				if (!res.ok) throw new Error((j && j.error) || ('HTTP ' + res.status));
				state.providers = Array.isArray(j.providers) ? j.providers : [];
				state.provider = j.defaultProvider || (state.providers[0] && state.providers[0].id) || '';
				if (j.limits) {
					state.limits = j.limits;
				}
				return j;
			});
		});
	}

	function aiError(status, text, isCustom) {
		var msg = text || '';
		var code = '';
		try {
			var j = JSON.parse(text);
			var e = j.error;
			if (e && typeof e === 'object') msg = e.message || e.code || text;
			else msg = e || j.message || text;
			code = j.code || (e && e.code) || '';
		} catch (e) {}
		var err = new Error(msg || ('HTTP ' + status));
		err.status = status;
		err.code = code;
		if (status === 401 || (isCustom && status === 403)) err.fatal = 'auth';
		else if (!isCustom && (status === 429 || code === 'quota')) err.fatal = 'quota';
		return err;
	}

	function callAi(prompt, provider) {
		var ctrl = new AbortController();
		var timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 120000);
		var base = state.auth.base || DEFAULT_BASE;
		var body = { task: 'chat', messages: [{ role: 'user', content: prompt }] };
		if (provider) body.provider = provider;
		return fetch(base + '/api/ai', {
			method: 'POST',
			headers: apiHeaders(),
			body: JSON.stringify(body),
			signal: ctrl.signal
		}).then(function (res) {
			return res.text().then(function (t) {
				clearTimeout(timer);
				if (!res.ok) throw aiError(res.status, t);
				return t;
			});
		}, function (err) {
			clearTimeout(timer);
			if (err && err.name === 'AbortError') throw new Error('请求超时');
			throw err;
		});
	}

	function callAiWithFallback(prompt) {
		var ids = state.providers.map(function (p) { return p.id; });
		if (!ids.length) ids = [state.provider || '', ''];
		// 先试当前 provider，再试其它可用模型
		var order = [state.provider].concat(ids).filter(function (v, i, a) { return v != null && a.indexOf(v) === i; });
		var lastErr = null;
		function attempt(idx) {
			if (idx >= order.length) return Promise.reject(lastErr || new Error('没有可用的 AI 模型'));
			return callAi(prompt, order[idx]).catch(function (err) {
				lastErr = err;
				if (err && (err.fatal === 'auth' || err.fatal === 'quota')) throw err;
				return attempt(idx + 1);
			});
		}
		return attempt(0);
	}

	/* ---------- 自定义 OpenAI 兼容 API ---------- */
	function callCustomAi(prompt) {
		var endpoint = customEndpoint();
		var model = trimStr(state.custom.model);
		var key = trimStr(state.custom.key);
		if (!endpoint || !model) return Promise.reject(new Error('请先填写自定义 API 地址和模型'));
		var ctrl = new AbortController();
		var timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 120000);
		var headers = { 'Content-Type': 'application/json' };
		if (key) headers['Authorization'] = 'Bearer ' + key;
		var body = {
			model: model,
			messages: [{ role: 'user', content: prompt }],
			temperature: 0.3,
			stream: false
		};
		return fetch(endpoint, {
			method: 'POST',
			headers: headers,
			body: JSON.stringify(body),
			signal: ctrl.signal
		}).then(function (res) {
			return res.text().then(function (t) {
				clearTimeout(timer);
				if (!res.ok) throw aiError(res.status, t, true);
				return t;
			});
		}, function (err) {
			clearTimeout(timer);
			if (err && err.name === 'AbortError') throw new Error('请求超时');
			throw err;
		});
	}

	function extractOpenAiContent(text) {
		var j = null;
		try { j = JSON.parse(text); } catch (e) { throw new Error('接口返回的不是 JSON：' + String(text || '').slice(0, 80)); }
		if (j && j.error) {
			var m = j.error.message || j.error.code || j.error;
			throw new Error(typeof m === 'string' ? m : JSON.stringify(m));
		}
		var choice = j && j.choices && j.choices[0];
		var content = choice && choice.message ? choice.message.content : (choice && choice.text);
		if (Array.isArray(content)) {
			content = content.map(function (p) { return p && (p.text || p.content) ? (p.text || p.content) : ''; }).join('');
		}
		if (typeof content !== 'string' || !content.trim()) {
			throw new Error('接口没有返回内容（请检查模型名或接口是否兼容 OpenAI 格式）');
		}
		return content;
	}

	/* 按当前模式调用模型：统一返回文本 */
	function callModel(prompt) {
		if (state.mode === 'custom') {
			return callCustomAi(prompt).then(extractOpenAiContent);
		}
		return callAiWithFallback(prompt);
	}

	/* ---------- 提示词与解析 ---------- */
	function buildPrompt(batch) {
		var lines = [
			'你是书签整理助手。请为下面每个网站生成中文简介 desc 和 2-4 个中文标签 tags。',
			'要求：',
			'1) desc：18-36 个字，具体说明这个网站是什么、能做什么；不要以“这是一个”开头；不要编造；如果该条已经给出“已有简介”，desc 必须返回空字符串 ""。',
			'2) tags：2-4 个，每个 2-6 个字，表示领域或用途，去重；如果该条已经给出“已有标签”，tags 必须返回空数组 []。',
			'3) 只输出一个 JSON 数组，不要解释，不要 Markdown 代码块。每项格式：{"i":序号,"desc":"...","tags":["...","..."]}。',
			'',
			'书签列表：'
		];
		batch.forEach(function (it, idx) {
			lines.push('[' + idx + '] 标题：' + trimStr(it.title));
			lines.push('网址：' + it.url);
			if (trimStr(it.desc)) lines.push('已有简介：' + trimStr(it.desc));
			if (it.tags && it.tags.length) lines.push('已有标签：' + it.tags.join('、'));
		});
		return lines.join('\n');
	}

	function parseAiArray(text) {
		if (!text) return null;
		var s = String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
		var a = s.indexOf('['), b = s.lastIndexOf(']');
		if (a < 0 || b <= a) return null;
		try {
			var arr = JSON.parse(s.slice(a, b + 1));
			return Array.isArray(arr) ? arr : null;
		} catch (e) { return null; }
	}

	function cleanDesc(v) {
		return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, MAX_DESC);
	}
	function cleanTags(v) {
		if (!Array.isArray(v)) return [];
		var out = [], seen = {};
		v.forEach(function (t) {
			var s = String(t == null ? '' : t).replace(/^#+/, '').replace(/\s+/g, ' ').trim().slice(0, 8);
			if (!s) return;
			var k = s.toLowerCase();
			if (seen[k]) return;
			seen[k] = 1;
			out.push(s);
		});
		return out.slice(0, MAX_TAGS);
	}

	/* ---------- 保存 AI 数据（防抖 + 串行） ---------- */
	function scheduleSave(immediate) {
		if (state.saveTimer) clearTimeout(state.saveTimer);
		var doSave = function () {
			state.saveTimer = null;
			var payload = {};
			payload[AI_KEY] = state.data;
			state.saving = (state.saving || Promise.resolve()).then(function () { return storageSet(payload); });
		};
		if (immediate) doSave();
		else state.saveTimer = setTimeout(doSave, 600);
	}
	function flushSave() {
		if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
		var payload = {};
		payload[AI_KEY] = state.data;
		state.saving = (state.saving || Promise.resolve()).then(function () { return storageSet(payload); });
		return state.saving;
	}

	/* ---------- 处理一批 ---------- */
	function applyBatch(batch, arr) {
		var appliedDesc = 0, appliedTags = 0, missing = 0;
		batch.forEach(function (it, idx) {
			var r = null;
			for (var i = 0; i < arr.length; i++) {
				var x = arr[i];
				if (x && (Number(x.i) === idx || String(x.i) === String(idx))) { r = x; break; }
			}
			if (!r) { missing += 1; return; }
			var k = urlKey(it.url);
			if (!k) return;
			var cur = state.data[k] || { desc: '', tags: [] };
			var wantDesc = !trimStr(it.desc);
			var wantTags = !(Array.isArray(it.tags) && it.tags.length);
			if (wantDesc) {
				var d = cleanDesc(r.desc);
				if (d) { cur.desc = d; appliedDesc += 1; }
			}
			if (wantTags) {
				var t = cleanTags(r.tags);
				if (t.length) { cur.tags = t; appliedTags += 1; }
			}
			cur.at = Date.now();
			state.data[k] = cur;
		});
		return { desc: appliedDesc, tags: appliedTags, missing: missing };
	}

	function processBatch(batch) {
		var prompt = buildPrompt(batch);
		return callModel(prompt).then(function (text) {
			var arr = parseAiArray(text);
			if (!arr) throw new Error('模型返回无法解析为 JSON');
			return applyBatch(batch, arr);
		}).catch(function (err) {
			if (err && err.fatal) throw err;
			// 解析失败 / 网络抖动 / 限流：稍等后重试一次
			var wait = (err && err.status === 429) ? 3000 : 300;
			return new Promise(function (resolve) { setTimeout(resolve, wait); }).then(function () {
				return callModel(prompt);
			}).then(function (text) {
				var arr = parseAiArray(text);
				if (!arr) throw new Error('模型返回无法解析为 JSON（已重试）');
				return applyBatch(batch, arr);
			});
		});
	}

	/* ---------- 运行整体任务 ---------- */
	function prepareModels() {
		if (state.mode === 'custom') {
			readCustomInputs();
			var base = normalizeCustomBase(state.custom.base);
			if (!customConfigured()) return Promise.reject(new Error('请先填写自定义 API 地址和模型'));
			return requestOriginPermission(base).then(function (ok) {
				if (!ok) throw new Error('没有获得访问 ' + base + ' 的权限');
				return saveCustom();
			}).then(function () {
				log('使用自定义 API：' + trimStr(state.custom.model) + '（' + base + '/chat/completions）');
			});
		}
		return loadProviders().then(function () {
			var names = (state.providers || []).map(function (p) { return p.name + '(' + p.model + ')'; }).join(' / ');
			log('可用免费模型：' + (names || '未知') + (state.providers.length > 1 ? '；失败会自动切换备用模型' : ''));
		});
	}

	function runJob() {
		if (state.running) return;
		var pending = computePending();
		if (!pending.length) { log('没有需要整理的条目。'); return; }
		if (state.mode === 'custom' && !customConfigured()) {
			readCustomInputs();
			if (!customConfigured()) {
				setStatus(els.runStatus, '请先填写自定义 API 地址和模型，并点「保存并测试连接」', true);
				return;
			}
		}
		state.running = true;
		state.stop = false;
		state.stats = { batches: 0, doneBatches: 0, addedDesc: 0, addedTags: 0, failed: 0 };
		els.log.textContent = '';
		els.startBtn.dataset.busy = '1';
		updateButtons();
		els.startBtn.textContent = '生成中…';
		els.progressBar.style.width = '0%';
		els.progressText.textContent = '准备中…';
		setStatus(els.runStatus, '');
		log('待整理 ' + pending.length + ' 条；服务：' + (state.mode === 'custom'
			? '自定义 API（' + trimStr(state.custom.model) + '）'
			: (state.auth.token ? (state.auth.vip ? '笔记站 VIP 不限次' : '笔记站 ' + (state.auth.name || '已登录')) : '笔记站匿名（每天 20 次）')));

		prepareModels().then(function () {
			var batches = [];
			for (var i = 0; i < pending.length; i += BATCH) batches.push(pending.slice(i, i + BATCH));
			state.stats.batches = batches.length;
			var next = 0;
			var fatal = null;

			function progress() {
				var s = state.stats;
				var pct = s.batches ? Math.round(s.doneBatches / s.batches * 100) : 0;
				els.progressBar.style.width = pct + '%';
				els.progressText.textContent = '进度 ' + pct + '% · 批次 ' + s.doneBatches + '/' + s.batches + ' · 新增简介 ' + s.addedDesc + ' 条 · 新增标签 ' + s.addedTags + ' 条' + (s.failed ? ' · 失败 ' + s.failed + ' 批' : '');
			}

			function worker() {
				if (state.stop || fatal) return Promise.resolve();
				if (next >= batches.length) return Promise.resolve();
				var bi = next++;
				var batch = batches[bi];
				return processBatch(batch).then(function (res) {
					state.stats.doneBatches += 1;
					state.stats.addedDesc += res.desc;
					state.stats.addedTags += res.tags;
					if (res.missing) {
						state.stats.failed += 1;
						log('批次 ' + (bi + 1) + ' 有 ' + res.missing + ' 条未返回结果，稍后重新读取队列可补生成', 'err');
					}
					scheduleSave(false);
					progress();
					return worker();
				}, function (err) {
					if (err && err.fatal) {
						fatal = err;
						if (err.fatal === 'auth') log(state.mode === 'custom' ? ('自定义 API 鉴权失败：' + (err.message || '')) : '登录状态失效：请重新输入口令登录后再继续。', 'err');
						else if (err.fatal === 'quota') log('免费额度已用完：' + (err.message || ''), 'err');
						return Promise.resolve();
					}
					state.stats.failed += 1;
					state.stats.doneBatches += 1;
					log('批次 ' + (bi + 1) + ' 失败：' + (err && err.message ? err.message : err), 'err');
					progress();
					return worker();
				});
			}

			var workers = [];
			for (var w = 0; w < Math.min(CONCURRENCY, batches.length); w++) workers.push(worker());
			return Promise.all(workers).then(function () {
				state.running = false;
				delete els.startBtn.dataset.busy;
				return flushSave().then(function () {
					refreshQueueFromData();
					progress();
					if (fatal) {
						setStatus(els.runStatus, fatal.fatal === 'auth'
							? (state.mode === 'custom' ? '自定义 API 鉴权失败，请检查 API Key' : '登录失效，请重新登录')
							: '额度已用完，明天再试或登录 VIP 账号', true);
						log('已停止。已生成的结果已保存，不会丢失。', 'err');
					} else if (state.stop) {
						setStatus(els.runStatus, '已停止，可再次点「开始生成」继续');
						log('已手动停止，已生成的结果已保存。', 'ok');
					} else {
						setStatus(els.runStatus, '生成完成：新增简介 ' + state.stats.addedDesc + ' 条、标签 ' + state.stats.addedTags + ' 条');
						log('全部完成。回到插件弹窗点「导出 pintree.json」即可带上 AI 简介和标签。', 'ok');
					}
					renderQueue();
				});
			});
		}).catch(function (err) {
			state.running = false;
			delete els.startBtn.dataset.busy;
			updateButtons();
			renderQueue();
			setStatus(els.runStatus, '无法开始：' + (err && err.message ? err.message : err), true);
			log('准备 AI 服务失败：' + (err && err.message ? err.message : err), 'err');
		});
	}

	/* ---------- 事件绑定 ---------- */
	els.modeSeg.addEventListener('click', function (e) {
		var btn = e.target && e.target.closest ? e.target.closest('.seg-btn') : null;
		if (!btn) return;
		setMode(btn.getAttribute('data-mode'));
	});
	els.customSaveBtn.addEventListener('click', function () {
		readCustomInputs();
		var base = normalizeCustomBase(state.custom.base);
		if (!customConfigured()) { setStatus(els.customStatus, '请填写 API 地址和模型（例如 https://api.deepseek.com/v1 + deepseek-chat）', true); return; }
		setStatus(els.customStatus, '正在保存并测试连接…');
		els.customSaveBtn.disabled = true;
		requestOriginPermission(base).then(function (ok) {
			if (!ok) throw new Error('没有获得访问 ' + base + ' 的权限');
			return saveCustom();
		}).then(function () {
			renderAuth();
			return callCustomAi('只回复两个字：收到').then(extractOpenAiContent);
		}).then(function (txt) {
			els.customSaveBtn.disabled = false;
			var shown = String(txt || '').replace(/\s+/g, ' ').trim().slice(0, 40);
			setStatus(els.customStatus, '连接成功（模型回复：' + shown + '），设置已保存');
			renderAuth();
		}).catch(function (err) {
			els.customSaveBtn.disabled = false;
			setStatus(els.customStatus, '测试失败：' + (err && err.message ? err.message : err), true);
		});
	});
	els.custKey.addEventListener('keydown', function (e) { if (e.key === 'Enter') els.customSaveBtn.click(); });
	els.loginBtn.addEventListener('click', login);
	els.key.addEventListener('keydown', function (e) { if (e.key === 'Enter') login(); });
	els.logoutBtn.addEventListener('click', function () {
		state.auth = { base: normalizeBase(els.base.value), token: '', name: '', vip: false, uid: '' };
		storageSet({ [AI_AUTH_KEY]: state.auth }).then(function () {
			renderAuth();
			setStatus(els.authStatus, '已退出登录');
		});
	});
	els.startBtn.addEventListener('click', runJob);
	els.stopBtn.addEventListener('click', function () {
		state.stop = true;
		setStatus(els.runStatus, '正在停止（等待当前批次返回）…');
	});
	els.reloadBtn.addEventListener('click', function () { loadAll(); });

	function loadAll() {
		return storageGet([AI_KEY, AI_QUEUE_KEY, AI_AUTH_KEY, AI_CUSTOM_KEY, AI_MODE_KEY]).then(function (res) {
			state.data = (res[AI_KEY] && typeof res[AI_KEY] === 'object') ? res[AI_KEY] : {};
			var q = res[AI_QUEUE_KEY];
			state.queue = (q && Array.isArray(q.items)) ? q.items : [];
			if (res[AI_AUTH_KEY] && typeof res[AI_AUTH_KEY] === 'object') {
				state.auth = Object.assign({ base: DEFAULT_BASE, token: '', name: '', vip: false, uid: '' }, res[AI_AUTH_KEY]);
			}
			if (res[AI_CUSTOM_KEY] && typeof res[AI_CUSTOM_KEY] === 'object') {
				state.custom = {
					base: trimStr(res[AI_CUSTOM_KEY].base),
					model: trimStr(res[AI_CUSTOM_KEY].model),
					key: trimStr(res[AI_CUSTOM_KEY].key)
				};
			}
			if (res[AI_MODE_KEY] === 'custom' || res[AI_MODE_KEY] === 'notes') state.mode = res[AI_MODE_KEY];
			fillCustomInputs();
			// 队列里的 desc / tags 可能已被旧的 AI 缓存补充过：用最新缓存刷新一次展示
			state.queue = state.queue.map(function (it) {
				var cur = state.data[urlKey(it.url)];
				var out = { title: it.title, url: it.url, desc: it.desc || '', tags: Array.isArray(it.tags) ? it.tags.slice() : [] };
				if (cur) {
					if (!out.desc && cur.desc) out.desc = cur.desc;
					if (!out.tags.length && cur.tags && cur.tags.length) out.tags = cur.tags.slice();
				}
				return out;
			});
			renderAuth();
			renderQueue();
			if (!state.queue.length) {
				log('队列为空：请回到插件弹窗勾选书签文件夹，再点右上角「AI 整理」。', 'err');
			} else {
				var pending = computePending();
				log('已读取队列：' + state.queue.length + ' 条书签，其中 ' + pending.length + ' 条缺简介或标签。');
				if (state.mode === 'custom') {
					log('当前使用自定义 API：' + (customConfigured() ? trimStr(state.custom.model) + '（' + normalizeCustomBase(state.custom.base) + '）' : '尚未配置'));
				} else {
					loadProviders().then(function (j) {
						var names = (state.providers || []).map(function (p) { return p.name + '(' + p.model + ')'; }).join(' / ');
						log('笔记站可用免费模型：' + (names || '未返回'));
					}).catch(function () {});
				}
			}
		});
	}

	loadAll();
})();
