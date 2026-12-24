/* AI 整理书签：读取弹窗写入的待整理队列，调用「笔记站」的站内免费 AI 生成简介与标签。
 * 结果按规范化网址缓存在 chrome.storage.local 的 pintreeAiData，弹窗导出时自动合并。
 */
(function () {
	'use strict';

	var AI_KEY = 'pintreeAiData';
	var AI_QUEUE_KEY = 'pintreeAiQueue';
	var AI_AUTH_KEY = 'pintreeAiAuth';
	var DEFAULT_BASE = 'https://notes-4fi.pages.dev';
	var BATCH = 12;          // 每次请求整理多少条书签
	var CONCURRENCY = 3;     // 并发请求数
	var MAX_TAGS = 4;
	var MAX_DESC = 120;

	var $ = function (id) { return document.getElementById(id); };
	var els = {
		base: $('aiBase'), name: $('aiName'), key: $('aiKey'),
		loginBtn: $('loginBtn'), logoutBtn: $('logoutBtn'), authBadge: $('authBadge'), authStatus: $('authStatus'),
		queueBadge: $('queueBadge'), stTotal: $('stTotal'), stDesc: $('stDesc'), stTags: $('stTags'), stTodo: $('stTodo'),
		startBtn: $('startBtn'), stopBtn: $('stopBtn'), reloadBtn: $('reloadBtn'), runStatus: $('runStatus'),
		progressBar: $('progressBar'), progressText: $('progressText'), log: $('log')
	};

	var state = {
		auth: { base: DEFAULT_BASE, token: '', name: '', vip: false, uid: '' },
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

	function renderAuth() {
		var a = state.auth;
		if (a.token) {
			els.authBadge.textContent = '已登录：' + (a.name || '账号') + (a.vip ? ' · VIP 不限次' : ' · 普通账号');
			els.authBadge.className = 'badge on';
			els.logoutBtn.hidden = false;
			setStatus(els.authStatus, '已保存登录状态（90 天内有效），可以直接开始生成。');
		} else {
			els.authBadge.textContent = '未登录（匿名每天 20 次）';
			els.authBadge.className = 'badge warn';
			els.logoutBtn.hidden = true;
		}
		els.base.value = a.base || DEFAULT_BASE;
		els.name.value = a.name || '';
		updateButtons();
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
			loadProviders().catch(function () {});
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

	function aiError(status, text) {
		var msg = text || '';
		var code = '';
		try {
			var j = JSON.parse(text);
			msg = j.error || j.message || text;
			code = j.code || '';
		} catch (e) {}
		var err = new Error(msg || ('HTTP ' + status));
		err.status = status;
		err.code = code;
		if (status === 401) err.fatal = 'auth';
		else if (status === 429 || code === 'quota') err.fatal = 'quota';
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
		return callAiWithFallback(prompt).then(function (text) {
			var arr = parseAiArray(text);
			if (!arr) throw new Error('模型返回无法解析为 JSON');
			return applyBatch(batch, arr);
		}).catch(function (err) {
			if (err && err.fatal) throw err;
			// 解析失败 / 网络抖动重试一次
			return callAiWithFallback(prompt).then(function (text) {
				var arr = parseAiArray(text);
				if (!arr) throw new Error('模型返回无法解析为 JSON（已重试）');
				return applyBatch(batch, arr);
			});
		});
	}

	/* ---------- 运行整体任务 ---------- */
	function runJob() {
		if (state.running) return;
		var pending = computePending();
		if (!pending.length) { log('没有需要整理的条目。'); return; }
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
		log('待整理 ' + pending.length + ' 条；模型：' + (state.auth.token ? (state.auth.vip ? 'VIP 不限次' : state.auth.name || '已登录') : '匿名（每天 20 次）'));

		loadProviders().then(function (j) {
			var names = (state.providers || []).map(function (p) { return p.name + '(' + p.model + ')'; }).join(' / ');
			log('可用免费模型：' + (names || '未知') + (state.providers.length > 1 ? '；失败会自动切换备用模型' : ''));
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
						if (err.fatal === 'auth') log('登录状态失效：请重新输入口令登录后再继续。', 'err');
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
						setStatus(els.runStatus, fatal.fatal === 'auth' ? '登录失效，请重新登录' : '额度已用完，明天再试或登录 VIP 账号', true);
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
			setStatus(els.runStatus, '无法读取 AI 配置：' + (err && err.message ? err.message : err), true);
			log('读取 /api/ai 失败：' + (err && err.message ? err.message : err), 'err');
		});
	}

	/* ---------- 事件绑定 ---------- */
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
		return storageGet([AI_KEY, AI_QUEUE_KEY, AI_AUTH_KEY]).then(function (res) {
			state.data = (res[AI_KEY] && typeof res[AI_KEY] === 'object') ? res[AI_KEY] : {};
			var q = res[AI_QUEUE_KEY];
			state.queue = (q && Array.isArray(q.items)) ? q.items : [];
			if (res[AI_AUTH_KEY] && typeof res[AI_AUTH_KEY] === 'object') {
				state.auth = Object.assign({ base: DEFAULT_BASE, token: '', name: '', vip: false, uid: '' }, res[AI_AUTH_KEY]);
			}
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
				loadProviders().then(function (j) {
					var names = (state.providers || []).map(function (p) { return p.name + '(' + p.model + ')'; }).join(' / ');
					log('笔记站可用免费模型：' + (names || '未返回'));
				}).catch(function () {});
			}
		});
	}

	loadAll();
})();
