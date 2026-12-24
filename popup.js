/* Pintree 书签导出 v1.0.2
 * 把 Chrome 书签导出为 Pintree 导航站可用的 JSON：
 *   [{ type: "folder", title: "...", lock?: "...", children: [ ... ] }]
 * 支持选择文件夹、重命名任意文件夹、给任意文件夹加 lock；
 * 导出时自动抓取线上 json/pintree.json，按网址合并后台维护的网站介绍（desc）与自定义图标（icon）。
 */
(function () {
	'use strict';

	var STORE_KEY = 'pintreeExporter';
	var DEFAULT_ROOT_NAME = '我的收藏';
	var DEFAULT_LOCK = 'IA==';
	var EXPORT_FILENAME = 'pintree.json';
	/* 线上成书签数据：优先站点域名，失败再试 GitHub 原始文件 */
	var ONLINE_URLS = [
		'https://xhxh.vip/json/pintree.json',
		'https://raw.githubusercontent.com/httcup/httcup.github.io/gh-pages/json/pintree.json'
	];

	/* ---------- 图标 ---------- */
	var ICON_FOLDER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4.2c.5 0 .97.24 1.26.65L11.3 8H19.5A1.5 1.5 0 0 1 21 9.5v8A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5Z"/></svg>';
	var ICON_CHEV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';
	var ICON_EDIT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
	var ICON_LOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2.5"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';

	/* ---------- DOM ---------- */
	var treeEl = document.getElementById('tree');
	var filterInput = document.getElementById('filterInput');
	var rootNameInput = document.getElementById('rootNameInput');
	var rootPanel = document.getElementById('rootPanel');
	var summaryEl = document.getElementById('summary');
	var statusEl = document.getElementById('status');
	var exportBtn = document.getElementById('exportBtn');
	var copyBtn = document.getElementById('copyBtn');
	var expandBtn = document.getElementById('expandBtn');
	var collapseBtn = document.getElementById('collapseBtn');
	var ghTokenInput = document.getElementById('ghToken');
	var ghRepoInput = document.getElementById('ghRepo');
	var ghBranchInput = document.getElementById('ghBranch');
	var ghPathInput = document.getElementById('ghPath');
	var ghAutoInput = document.getElementById('ghAuto');
	var ghPushBtn = document.getElementById('ghPushBtn');
	var aiBtn = document.getElementById('aiBtn');
	var ghSetBtn = document.getElementById('ghSetBtn');
	var ghModal = document.getElementById('ghModal');
	var ghCloseBtn = document.getElementById('ghCloseBtn');
	var ghCancelBtn = document.getElementById('ghCancelBtn');
	var ghSaveBtn = document.getElementById('ghSaveBtn');

	/* ---------- 状态 ---------- */
	var state = {
		tree: null,          // Chrome 书签根节点（id = '0'）
		nodes: {},           // id -> 书签节点（仅保留需要的字段）
		parents: {},         // id -> 父节点 id
		selected: [],        // 显式勾选的文件夹 id（互不为祖先/后代）
		opts: {},            // id -> { name?: string, lock?: string } 仅保存与默认不同的项
		rootName: DEFAULT_ROOT_NAME,
		expanded: {},        // id -> true
		editing: null,       // 正在编辑配置的文件夹 id
		filter: '',
		onlineMeta: {},      // 线上数据索引：规范化网址 -> { desc, icon }
		onlineState: 'idle', // idle | loading | ok | err
		onlinePromise: null,
		mergedDescs: 0,      // 本次导出合并的简介条数（线上 + AI）
		mergedTags: 0,       // 本次导出合并的标签条数
		aiData: {},          // AI 生成结果缓存：规范化网址 -> { desc, tags, at }
		hasSelection: false, // 当前是否有勾选可导出的文件夹
		gh: {                // GitHub 直接更新配置（存 chrome.storage.local）
			token: '',
			repo: 'httcup/httcup.github.io',
			branch: 'gh-pages',
			path: 'json/pintree.json',
			auto: true
		},
		ghBusy: false
	};
	var GH_KEY = 'pintreeExporterGh';
	var AI_KEY = 'pintreeAiData';
	var AI_QUEUE_KEY = 'pintreeAiQueue';
	var saveTimer = null;

	/* ---------- 工具 ---------- */
	function esc(s) {
		return String(s == null ? '' : s)
			.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
			.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
	}
	function trimStr(s) { return (s == null ? '' : String(s)).trim(); }
	function isFolder(node) { return !!(node && node.children); }

	/* ---------- 建立索引 ---------- */
	function indexTree(node, parentId) {
		var slim = {
			id: String(node.id),
			parentId: parentId == null ? null : String(parentId),
			title: node.title || '',
			url: node.url || '',
			children: null
		};
		state.nodes[slim.id] = slim;
		if (parentId != null) state.parents[slim.id] = String(parentId);
		if (node.children) {
			slim.children = node.children.map(function (c) { return indexTree(c, slim.id); });
		}
		return slim;
	}

	function countLinks(node) {
		var n = 0;
		(node.children || []).forEach(function (c) {
			if (c.url) n += 1;
			else n += countLinks(c);
		});
		return n;
	}
	function countFolders(node) {
		var n = 0;
		(node.children || []).forEach(function (c) {
			if (!c.url) n += 1 + countFolders(c);
		});
		return n;
	}

	/* ---------- 选项读写 ---------- */
	function getOpt(id) {
		return state.opts[id] || {};
	}
	function effectiveTitle(node) {
		var o = getOpt(node.id);
		return trimStr(o.name) || node.title || '未命名';
	}
	function effectiveLock(node) {
		var o = getOpt(node.id);
		return trimStr(o.lock);
	}
	function isRenamed(node) {
		return !!trimStr(getOpt(node.id).name) && trimStr(getOpt(node.id).name) !== (node.title || '');
	}

	function setOptName(id, value) {
		var node = state.nodes[id];
		var v = trimStr(value);
		if (!v || (node && v === node.title)) {
			if (state.opts[id]) {
				delete state.opts[id].name;
				if (!state.opts[id].lock) delete state.opts[id];
			}
		} else {
			(state.opts[id] = state.opts[id] || {}).name = v;
		}
		persist();
	}
	function setOptLock(id, value) {
		var v = trimStr(value);
		if (!v) {
			if (state.opts[id]) {
				delete state.opts[id].lock;
				if (!state.opts[id].name) delete state.opts[id];
			}
		} else {
			(state.opts[id] = state.opts[id] || {}).lock = v;
		}
		persist();
	}

	/* ---------- 选择逻辑 ---------- */
	function isSelected(id) {
		return state.selected.indexOf(id) >= 0;
	}
	function hasSelectedAncestor(id) {
		var p = state.parents[id];
		while (p && p !== '0') {
			if (isSelected(p)) return true;
			p = state.parents[p];
		}
		return false;
	}
	function collectFolderDescendants(node, out) {
		(node.children || []).forEach(function (c) {
			if (isFolder(c)) {
				out.push(c.id);
				collectFolderDescendants(c, out);
			}
		});
	}
	function onToggleCheck(id, checked) {
		if (checked) {
			if (!isSelected(id)) state.selected.push(id);
			var desc = [];
			collectFolderDescendants(state.nodes[id], desc);
			desc.forEach(function (d) {
				var i = state.selected.indexOf(d);
				if (i >= 0) state.selected.splice(i, 1);
			});
		} else {
			var i = state.selected.indexOf(id);
			if (i >= 0) state.selected.splice(i, 1);
		}
		persist();
		renderTree();
		updateSummary();
	}

	/** 按书签树顺序返回顶层被选中的节点（不含被其他选中节点包含的） */
	function rootSelections() {
		var out = [];
		(function walk(list) {
			(list || []).forEach(function (n) {
				if (!isFolder(n)) return;
				if (isSelected(n.id)) { out.push(n); return; }
				walk(n.children);
			});
		})(state.tree ? state.tree.children : []);
		return out;
	}

	/* ---------- 线上 desc / icon 同步 ---------- */
	/* 把网址规范化成若干匹配键：忽略 http/https 差异、www. 前缀、末尾斜杠与 #hash */
	function urlKeys(raw) {
		var keys = [];
		var s = trimStr(raw);
		if (!s) return keys;
		try {
			var u = new URL(s);
			if (u.protocol !== 'http:' && u.protocol !== 'https:') return keys;
			var host = u.hostname.toLowerCase();
			var path = u.pathname.replace(/\/+$/, '');
			var tail = path + (u.search || '');
			keys.push(u.protocol + '//' + host + tail);
			var bare = host.replace(/^www\./, '');
			if (bare !== host) keys.push('//' + bare + tail);
			keys.push('//' + host + tail);
		} catch (e) { /* 非标准网址不参与匹配 */ }
		return keys;
	}

	function collectOnlineMeta(data) {
		var map = {};
		(function walk(list) {
			if (!Array.isArray(list)) return;
			list.forEach(function (n) {
				if (!n || typeof n !== 'object') return;
				if (Array.isArray(n.children)) walk(n.children);
				if (!n.url) return;
				var d = n.desc != null ? n.desc : n.description;
				d = d == null ? '' : String(d).replace(/\s+/g, ' ').trim();
				var ic = n.icon == null ? '' : String(n.icon).trim();
				var tg = [];
				if (Array.isArray(n.tags)) {
					tg = n.tags.map(function (t) { return String(t == null ? '' : t).trim(); }).filter(Boolean).slice(0, 8);
				}
				if (!d && !ic && !tg.length) return;
				urlKeys(n.url).forEach(function (k) {
					var cur = map[k];
					if (!cur) cur = map[k] = { desc: '', icon: '', tags: [] };
					if (!cur.desc && d) cur.desc = d;
					if (!cur.icon && ic) cur.icon = ic;
					if (!cur.tags.length && tg.length) cur.tags = tg.slice();
				});
			});
		})(data);
		return map;
	}

	function aiKeyOf(raw) {
		var keys = urlKeys(raw);
		return keys.length ? keys[0] : trimStr(raw);
	}
	function lookupAi(url) {
		var map = state.aiData || {};
		return map[aiKeyOf(url)] || map[trimStr(url)] || null;
	}

	function lookupOnline(url) {
		var map = state.onlineMeta;
		if (!map) return null;
		var keys = urlKeys(url);
		for (var i = 0; i < keys.length; i++) {
			if (map[keys[i]]) return map[keys[i]];
		}
		return null;
	}

	function countMeta(map) {
		var n = 0;
		Object.keys(map).forEach(function (k) {
			if (/^https?:\/\//.test(k) && map[k] && map[k].desc) n += 1;
		});
		return n;
	}

	function fetchOnlineJson(url, timeoutMs) {
		return new Promise(function (resolve, reject) {
			var done = false;
			var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
			var timer = setTimeout(function () {
				if (done) return;
				done = true;
				if (ctrl) { try { ctrl.abort(); } catch (e) {} }
				reject(new Error('timeout'));
			}, timeoutMs || 6000);
			var opts = { cache: 'no-store', credentials: 'omit' };
			if (ctrl) opts.signal = ctrl.signal;
			fetch(url, opts).then(function (res) {
				if (!res.ok) throw new Error('HTTP ' + res.status);
				return res.json();
			}).then(function (data) {
				if (done) return;
				done = true;
				clearTimeout(timer);
				resolve(data);
			}, function (err) {
				if (done) return;
				done = true;
				clearTimeout(timer);
				reject(err);
			});
		});
	}

	function loadOnlineMeta() {
		if (state.onlineState === 'ok') return Promise.resolve(state.onlineMeta);
		if (state.onlinePromise) return state.onlinePromise;
		state.onlineState = 'loading';
		var p = Promise.resolve().then(function () {
			var chain = Promise.reject(new Error('no url'));
			ONLINE_URLS.forEach(function (u) {
				chain = chain.catch(function () {
					return fetchOnlineJson(u, 6000).then(function (data) {
						if (!Array.isArray(data)) throw new Error('bad json');
						return data;
					});
				});
			});
			return chain;
		}).then(function (data) {
			var map = collectOnlineMeta(data);
			state.onlineMeta = map;
			state.onlineState = 'ok';
			state.onlinePromise = null;
			var n = countMeta(map);
			if (n > 0) setStatus('已从线上同步 ' + n + ' 条网站介绍，导出时会按网址自动保留');
			updateSummary();
			return map;
		}, function () {
			state.onlineMeta = {};
			state.onlineState = 'err';
			state.onlinePromise = null;
			updateSummary();
			return state.onlineMeta;
		});
		state.onlinePromise = p;
		return p;
	}

	/* ---------- 导出数据 ---------- */
	function folderToNode(folder) {
		var out = { type: 'folder', title: effectiveTitle(folder) };
		var lock = effectiveLock(folder);
		if (lock) out.lock = lock;
		out.children = (folder.children || []).map(function (c) {
			if (c.url) {
				var link = { type: 'link', title: c.title || c.url, url: c.url };
				var meta = lookupOnline(c.url);
				var ai = lookupAi(c.url);
				var desc = (meta && meta.desc) || (ai && ai.desc) || '';
				if (desc) { link.desc = desc; state.mergedDescs += 1; }
				if (meta && meta.icon) link.icon = meta.icon;
				var tags = (meta && meta.tags && meta.tags.length) ? meta.tags : ((ai && ai.tags && ai.tags.length) ? ai.tags : []);
				if (tags.length) { link.tags = tags.slice(0, 8); state.mergedTags += 1; }
				return link;
			}
			return folderToNode(c);
		});
		return out;
	}

	function buildData() {
		var roots = rootSelections();
		if (!roots.length) return null;
		state.mergedDescs = 0;
		state.mergedTags = 0;
		if (roots.length === 1) return [folderToNode(roots[0])];
		var name = trimStr(state.rootName) || DEFAULT_ROOT_NAME;
		return [{
			type: 'folder',
			title: name,
			children: roots.map(folderToNode)
		}];
	}

	function buildJSON() {
		var data = buildData();
		return data ? JSON.stringify(data) : null;
	}

	/* ---------- 持久化 ---------- */
	function persist() {
		clearTimeout(saveTimer);
		saveTimer = setTimeout(function () {
			try {
				chrome.storage.local.set({
					[STORE_KEY]: {
						rootName: state.rootName,
						selected: state.selected.slice(),
						opts: state.opts
					}
				});
			} catch (e) { /* 忽略存储失败 */ }
		}, 150);
	}

	function restore(saved) {
		if (!saved || typeof saved !== 'object') return;
		if (typeof saved.rootName === 'string' && trimStr(saved.rootName)) {
			state.rootName = saved.rootName;
		}
		if (Array.isArray(saved.selected)) {
			state.selected = saved.selected.map(String).filter(function (id) {
				return isFolder(state.nodes[id]);
			});
			// 清理：若同时存在祖先与后代，只保留祖先
			state.selected = state.selected.filter(function (id) {
				var p = state.parents[id];
				while (p && p !== '0') {
					if (state.selected.indexOf(p) >= 0) return false;
					p = state.parents[p];
				}
				return true;
			});
		}
		if (saved.opts && typeof saved.opts === 'object') {
			var clean = {};
			Object.keys(saved.opts).forEach(function (id) {
				if (!isFolder(state.nodes[id])) return;
				var o = saved.opts[id] || {};
				var item = {};
				if (trimStr(o.name)) item.name = trimStr(o.name);
				if (trimStr(o.lock)) item.lock = trimStr(o.lock);
				if (item.name || item.lock) clean[id] = item;
			});
			state.opts = clean;
		}
	}

	/* ---------- 渲染 ---------- */
	function filterSet(query) {
		var q = trimStr(query).toLowerCase();
		if (!q) return null;
		var show = {};
		(function mark(node) {
			if (!isFolder(node)) return false;
			var self = (node.title || '').toLowerCase().indexOf(q) >= 0;
			var childHit = false;
			(node.children || []).forEach(function (c) {
				if (isFolder(c) && mark(c)) childHit = true;
			});
			if (self || childHit) { show[node.id] = true; return true; }
			return false;
		})(state.tree);
		return show;
	}

	function badgesHtml(node) {
		var parts = [];
		if (isRenamed(node)) {
			parts.push('<span class="badge" title="原名：' + esc(node.title) + '">已重命名</span>');
		}
		if (effectiveLock(node)) {
			parts.push('<span class="badge" title="lock: ' + esc(effectiveLock(node)) + '">' + ICON_LOCK + '已加锁</span>');
		}
		return parts.join('');
	}

	function cfgHtml(node) {
		var opt = getOpt(node.id);
		var renamed = isRenamed(node);
		var lockVal = trimStr(opt.lock);
		var hasLock = !!lockVal;
		var original = node.title || '';
		return '' +
			'<div class="cfg" data-cfg-for="' + esc(node.id) + '">' +
				'<div class="cfg-row">' +
					'<span class="cfg-lbl">导出名称</span>' +
					'<input type="text" class="cfg-name" data-act="cfgName" value="' + esc(renamed ? opt.name : '') + '" placeholder="' + esc('原名：' + original) + '" maxlength="120" autocomplete="off" spellcheck="false" aria-label="导出名称">' +
				'</div>' +
				'<div class="cfg-row">' +
					'<span class="cfg-lbl">加锁</span>' +
					'<label class="switch"><input type="checkbox" data-act="lockOn"' + (hasLock ? ' checked' : '') + '> 启用 lock</label>' +
					'<input type="text" class="cfg-lock" data-act="cfgLock" value="' + esc(hasLock ? lockVal : '') + '" placeholder="' + DEFAULT_LOCK + '" maxlength="120" autocomplete="off" spellcheck="false" aria-label="lock 值"' + (hasLock ? '' : ' disabled') + '>' +
				'</div>' +
				'<p class="cfg-hint">lock 会原样写入导出的 JSON，用于站点上前台访问密码校验（一般是 Base64，如 <code>IA==</code>）。留空即不加锁。</p>' +
				'<div class="cfg-actions">' +
					'<button type="button" data-act="cfgReset">恢复默认</button>' +
					'<button type="button" class="cfg-done" data-act="cfgDone">完成</button>' +
				'</div>' +
			'</div>';
	}

	function nodeHtml(node, depth, showSet) {
		if (showSet && !showSet[node.id]) return '';
		var hasChildFolders = (node.children || []).some(isFolder);
		var inherited = hasSelectedAncestor(node.id);
		var explicit = isSelected(node.id);
		var checked = inherited || explicit;
		var expanded = showSet ? true : !!state.expanded[node.id];
		var editing = state.editing === node.id;
		var title = effectiveTitle(node);
		var renamedCls = isRenamed(node) ? ' renamed' : '';
		var rowCls = 'row' + (checked ? ' included' : '') + (editing ? ' is-editing' : '');

		var html = '<div class="' + rowCls + '" data-id="' + esc(node.id) + '" role="treeitem" aria-selected="' + (checked ? 'true' : 'false') + '" aria-expanded="' + (hasChildFolders ? (expanded ? 'true' : 'false') : 'false') + '">';
		// 展开箭头
		if (hasChildFolders) {
			html += '<button type="button" class="twisty' + (expanded ? ' open' : '') + '" data-act="twisty" aria-label="' + (expanded ? '收起' : '展开') + '">' + ICON_CHEV + '</button>';
		} else {
			html += '<span class="twisty-sp" aria-hidden="true"></span>';
		}
		// 复选框
		html += '<input type="checkbox" class="row-check" data-act="check"' + (checked ? ' checked' : '') + (inherited ? ' disabled' : '') +
			' title="' + (inherited ? '已包含在上级选中文件夹中' : '勾选导出此文件夹') + '" aria-label="' + esc('选择文件夹：' + title) + '">';
		// 文件夹图标 + 名称 + 徽标
		html += '<span class="row-ico">' + ICON_FOLDER + '</span>';
		html += '<span class="fname' + renamedCls + '" data-role="fname" title="' + esc(title + (isRenamed(node) ? '（原名：' + node.title + '）' : '')) + '">' + esc(title) + '</span>';
		html += '<span class="badges" data-role="badges">' + badgesHtml(node) + '</span>';
		html += '<span class="row-fill"></span>';
		html += '<span class="row-cnt" title="包含书签数">' + countLinks(node) + '</span>';
		html += '<button type="button" class="edit-btn" data-act="edit" title="重命名 / 加锁" aria-label="' + esc('重命名或加锁：' + (node.title || '未命名')) + '">' + ICON_EDIT + '</button>';
		html += '</div>';

		if (editing) html += cfgHtml(node);

		if (hasChildFolders && expanded) {
			html += '<div class="kids" role="group">';
			(node.children || []).forEach(function (c) {
				if (isFolder(c)) html += nodeHtml(c, depth + 1, showSet);
			});
			html += '</div>';
		}
		return html;
	}

	function renderTree() {
		if (!state.tree) {
			treeEl.innerHTML = '<div class="tree-loading">正在读取书签…</div>';
			return;
		}
		var showSet = filterSet(state.filter);
		var html = '';
		(state.tree.children || []).forEach(function (top) {
			if (isFolder(top)) html += nodeHtml(top, 0, showSet);
		});
		if (!html) {
			html = '<div class="tree-empty">' + (trimStr(state.filter) ? '没有匹配的文件夹' : '还没有书签文件夹') + '</div>';
		}
		// 保持滚动位置
		var sc = treeEl.scrollTop;
		treeEl.innerHTML = html;
		treeEl.scrollTop = sc;
	}

	/** 行内更新（输入名称/锁时不重绘整棵树，避免输入框失焦） */
	function updateRowDisplay(id) {
		var node = state.nodes[id];
		if (!node) return;
		var row = treeEl.querySelector('.row[data-id="' + id + '"]');
		if (!row) return;
		var fname = row.querySelector('[data-role="fname"]');
		var badges = row.querySelector('[data-role="badges"]');
		var title = effectiveTitle(node);
		if (fname) {
			fname.textContent = title;
			fname.classList.toggle('renamed', isRenamed(node));
			fname.title = title + (isRenamed(node) ? '（原名：' + node.title + '）' : '');
		}
		if (badges) badges.innerHTML = badgesHtml(node);
	}

	function updateSummary() {
		var roots = rootSelections();
		var selectedNode = state.editing ? state.nodes[state.editing] : null;

		if (!roots.length) {
			summaryEl.textContent = '请勾选要导出的书签文件夹';
			summaryEl.className = 'summary';
			state.hasSelection = false;
			exportBtn.disabled = true;
			copyBtn.disabled = true;
			ghPushBtn.disabled = true;
			aiBtn.disabled = true;
			rootPanel.classList.toggle('dim', true);
			return;
		}

		var links = 0, folders = 0;
		roots.forEach(function (r) {
			links += countLinks(r);
			folders += 1 + countFolders(r);
		});

		var json = buildJSON() || '';
		var bytes = new Blob([json]).size;
		var sizeText = bytes >= 1024 * 1024
			? (bytes / 1024 / 1024).toFixed(2) + ' MB'
			: (bytes / 1024).toFixed(1) + ' KB';

		var multi = roots.length > 1;
		rootPanel.classList.toggle('dim', !multi);
		var hint = document.getElementById('rootHint');
		if (hint) {
			hint.textContent = multi
				? '已勾选 ' + roots.length + ' 个文件夹，它们会被包在这个外层文件夹里。'
				: '只勾选了一个文件夹，该文件夹直接作为顶层（名称可在行内 ✎ 中修改），此处名称不生效。';
		}

		summaryEl.className = 'summary ready';
		summaryEl.textContent = '已选 ' + roots.length + ' 个文件夹 · ' + folders + ' 个分类 · ' + links + ' 条书签 · 约 ' + sizeText
			+ (state.mergedDescs > 0 ? ' · 已合并简介 ' + state.mergedDescs + ' 条' : '')
			+ (state.mergedTags > 0 ? ' · 标签 ' + state.mergedTags + ' 条' : '');
		state.hasSelection = links > 0;
		exportBtn.disabled = links === 0;
		copyBtn.disabled = links === 0;
		aiBtn.disabled = links === 0;
		updateGhUi();
	}

	function setStatus(msg, isErr) {
		statusEl.textContent = msg || '';
		statusEl.className = 'status' + (isErr ? ' err' : '');
	}

	/* ---------- 交互 ---------- */
	treeEl.addEventListener('click', function (e) {
		var t = e.target.closest ? e.target.closest('[data-act]') : null;
		if (!t || !treeEl.contains(t)) return;
		var act = t.getAttribute('data-act');
		if (act === 'cfgName' || act === 'cfgLock') return; // 输入框，交给 input 事件
		var row = t.closest('.row');
		var cfg = t.closest('.cfg');
		var id = row ? row.getAttribute('data-id') : (cfg ? cfg.getAttribute('data-cfg-for') : null);
		if (!id) return;

		if (act === 'twisty') {
			state.expanded[id] = !state.expanded[id];
			renderTree();
		} else if (act === 'edit') {
			state.editing = state.editing === id ? null : id;
			renderTree();
			var cfgEl = treeEl.querySelector('.cfg[data-cfg-for="' + id + '"]');
			if (cfgEl) cfgEl.scrollIntoView({ block: 'nearest' });
			var nameInput = treeEl.querySelector('.cfg[data-cfg-for="' + id + '"] .cfg-name');
			if (nameInput) nameInput.focus();
		} else if (act === 'cfgDone') {
			state.editing = null;
			renderTree();
		} else if (act === 'cfgReset') {
			delete state.opts[id];
			persist();
			state.editing = id;
			renderTree();
			updateSummary();
		}
	});

	treeEl.addEventListener('change', function (e) {
		var t = e.target;
		var act = t && t.getAttribute ? t.getAttribute('data-act') : null;
		if (!act) return;
		if (act === 'check') {
			var row = t.closest('.row');
			if (!row) return;
			onToggleCheck(row.getAttribute('data-id'), t.checked);
		} else if (act === 'lockOn') {
			var cfg = t.closest('.cfg');
			if (!cfg) return;
			var id = cfg.getAttribute('data-cfg-for');
			if (t.checked) {
				setOptLock(id, getOpt(id).lock || DEFAULT_LOCK);
			} else {
				setOptLock(id, '');
			}
			state.editing = id;
			renderTree();
			updateSummary();
		}
	});

	treeEl.addEventListener('input', function (e) {
		var t = e.target;
		var act = t && t.getAttribute ? t.getAttribute('data-act') : null;
		if (!act) return;
		var cfg = t.closest('.cfg');
		if (!cfg) return;
		var id = cfg.getAttribute('data-cfg-for');
		if (act === 'cfgName') {
			setOptName(id, t.value);
			updateRowDisplay(id);
			updateSummary();
		} else if (act === 'cfgLock') {
			setOptLock(id, t.value);
			updateRowDisplay(id);
			updateSummary();
		}
	});

	filterInput.addEventListener('input', function () {
		state.filter = filterInput.value;
		renderTree();
	});

	rootNameInput.addEventListener('input', function () {
		state.rootName = rootNameInput.value;
		persist();
		updateSummary();
	});

	expandBtn.addEventListener('click', function () {
		(function walk(list) {
			(list || []).forEach(function (n) {
				if (!isFolder(n)) return;
				state.expanded[n.id] = true;
				walk(n.children);
			});
		})(state.tree ? state.tree.children : []);
		renderTree();
	});

	collapseBtn.addEventListener('click', function () {
		state.expanded = {};
		(state.tree ? state.tree.children : []).forEach(function (c) {
			if (isFolder(c)) state.expanded[c.id] = true; // 顶层三个容器保持展开，避免一片空白
		});
		renderTree();
	});

	/** 兜底：用 <a download> 触发下载，文件名同样是 pintree.json */
	function anchorDownload(url, filename) {
		var a = document.createElement('a');
		a.href = url;
		a.download = filename;
		a.rel = 'noopener';
		a.style.display = 'none';
		document.body.appendChild(a);
		a.click();
		setTimeout(function () { if (a.parentNode) a.parentNode.removeChild(a); }, 1500);
	}

	/* 先等线上 desc 同步完，再生成 JSON，保证合并结果写入导出文件 */
	function whenOnlineReady(fn) {
		if (state.onlineState === 'ok') { fn(); return; }
		if (state.onlineState === 'loading') {
			setStatus('正在同步线上已有的网站介绍…');
			loadOnlineMeta().then(fn);
			return;
		}
		// idle / err：尝试现拉一次（最多 6 秒），失败也照常继续
		setStatus('正在同步线上已有的网站介绍…');
		loadOnlineMeta().then(fn);
	}

	exportBtn.addEventListener('click', function () {
		whenOnlineReady(doExport);
	});

	function doExport() {
		var json = buildJSON();
		if (!json) { setStatus('请先勾选要导出的文件夹', true); return; }
		var sizeKb = (new Blob([json]).size / 1024).toFixed(1);
		// 用 data URL 而不是 blob URL：blob URL 属于弹窗页面，弹窗关闭后可能失效，
		// Chrome 会退回成「一串 UUID.json」这样的随机文件名；data URL 自带内容，文件名稳定为 pintree.json。
		var url = 'data:application/json;charset=utf-8;base64,' + utf8ToBase64(json);
		function afterDownload(msg) {
			setStatus(msg);
			if (state.gh.auto && ghConfigured()) pushToGithub(json);
		}
		try {
			// 文件名固定为 pintree.json；已存在同名文件时直接覆盖，不生成「pintree (1).json」
			var api = (typeof chrome !== 'undefined' && chrome.downloads && chrome.downloads.download)
				? chrome.downloads : null;
			if (!api) {
				anchorDownload(url, EXPORT_FILENAME);
				afterDownload('已导出 ' + EXPORT_FILENAME + '（' + sizeKb + ' KB），到下载目录查看');
				return;
			}
			api.download({
				url: url,
				filename: EXPORT_FILENAME,
				conflictAction: 'overwrite',
				saveAs: false
			}, function (downloadId) {
				var err = chrome.runtime && chrome.runtime.lastError;
				if (err || downloadId == null) {
					// 下载 API 不可用时退回浏览器原生下载，仍然命名为 pintree.json
					try { anchorDownload(url, EXPORT_FILENAME); } catch (e2) {}
					afterDownload('已导出 ' + EXPORT_FILENAME + '（' + sizeKb + ' KB），到下载目录查看');
				} else {
					afterDownload('已导出 ' + EXPORT_FILENAME + '（' + sizeKb + ' KB，同名文件已覆盖），到下载目录查看');
				}
			});
		} catch (e) {
			setStatus('导出失败：' + (e && e.message ? e.message : e), true);
		}
	}

	copyBtn.addEventListener('click', function () {
		whenOnlineReady(doCopy);
	});

	function doCopy() {
		var json = buildJSON();
		if (!json) return;
		function done(ok) {
			if (ok) setStatus('已复制 JSON 到剪贴板（' + (new Blob([json]).size / 1024).toFixed(1) + ' KB）');
			else setStatus('复制失败，请改用「导出 pintree.json」', true);
		}
		try {
			navigator.clipboard.writeText(json).then(function () { done(true); }, function () { done(false); });
		} catch (e) {
			done(false);
		}
	}

	/* ---------- GitHub 直接更新 ---------- */
	function utf8ToBase64(str) {
		var bytes = new TextEncoder().encode(String(str));
		var bin = '';
		var CH = 0x8000;
		for (var i = 0; i < bytes.length; i += CH) {
			bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
		}
		return btoa(bin);
	}

	function ghConfigured() {
		var g = state.gh;
		return !!(trimStr(g.token) && trimStr(g.repo) && trimStr(g.path));
	}
	function saveGh() {
		try { chrome.storage.local.set({ [GH_KEY]: state.gh }); } catch (e) { /* 忽略存储失败 */ }
	}
	function restoreGh(saved) {
		if (!saved || typeof saved !== 'object') return;
		if (typeof saved.token === 'string') state.gh.token = saved.token;
		if (trimStr(saved.repo)) state.gh.repo = trimStr(saved.repo);
		if (trimStr(saved.branch)) state.gh.branch = trimStr(saved.branch);
		if (trimStr(saved.path)) state.gh.path = trimStr(saved.path);
		if (typeof saved.auto === 'boolean') state.gh.auto = saved.auto;
	}
	function syncGhInputs() {
		ghTokenInput.value = state.gh.token;
		ghRepoInput.value = state.gh.repo;
		ghBranchInput.value = state.gh.branch;
		ghPathInput.value = state.gh.path;
		ghAutoInput.checked = !!state.gh.auto;
	}
	function updateGhUi() {
		var ok = ghConfigured();
		ghPushBtn.disabled = !state.hasSelection || state.ghBusy;
		ghPushBtn.classList.toggle('gh-off', !ok);
		ghPushBtn.title = ok
			? ('直接更新到 GitHub（' + state.gh.repo + ' · ' + state.gh.branch + (state.gh.auto ? ' · 导出时自动上传' : '') + '）')
			: '先点左侧齿轮填写 GitHub Token';
		ghSetBtn.title = ok ? 'GitHub 设置（已配置）' : 'GitHub 设置';
	}
	function ghSetStatus(msg, isErr) {
		setStatus(msg, isErr);
	}

	function openGhModal() {
		syncGhInputs();
		ghModal.hidden = false;
		if (!ghConfigured()) setTimeout(function () { try { ghTokenInput.focus(); } catch (e) {} }, 30);
	}
	function closeGhModal() {
		ghModal.hidden = true;
	}
	function saveGhFromInputs() {
		state.gh.token = trimStr(ghTokenInput.value);
		state.gh.repo = trimStr(ghRepoInput.value) || 'httcup/httcup.github.io';
		state.gh.branch = trimStr(ghBranchInput.value) || 'gh-pages';
		state.gh.path = trimStr(ghPathInput.value) || 'json/pintree.json';
		state.gh.auto = !!ghAutoInput.checked;
		saveGh();
		updateGhUi();
	}

	function ghHeaders(extra) {
		var h = {
			'Authorization': 'Bearer ' + trimStr(state.gh.token),
			'Accept': 'application/vnd.github+json',
			'X-GitHub-Api-Version': '2022-11-28'
		};
		if (extra) Object.keys(extra).forEach(function (k) { h[k] = extra[k]; });
		return h;
	}

	function ghApi(path, opts) {
		opts = opts || {};
		var init = {
			method: opts.method || 'GET',
			headers: ghHeaders(opts.headers),
			cache: 'no-store'
		};
		if (opts.body != null) init.body = opts.body;
		return fetch('https://api.github.com' + path, init).then(function (res) {
			return res.text().then(function (t) {
				var data = null;
				try { data = t ? JSON.parse(t) : null; } catch (e) { /* 非 JSON */ }
				if (!res.ok) {
					var msg = data && data.message ? data.message : ('HTTP ' + res.status);
					if (res.status === 401) msg = 'Token 无效或已过期（' + msg + '）';
					else if (res.status === 403) msg = '没有权限或触发了频率限制（' + msg + '）';
					else if (res.status === 404) msg = '找不到仓库 / 分支 / 文件，请检查配置（' + msg + '）';
					var err = new Error(msg);
					err.status = res.status;
					throw err;
				}
				return data;
			});
		});
	}

	function ghFilePath() {
		var p = trimStr(state.gh.path).replace(/^\/+/, '');
		return p.split('/').map(encodeURIComponent).join('/');
	}

	/* 把 JSON 提交到仓库指定文件（已存在则带 sha 覆盖），返回 commit 信息 */
	function pushToGithub(json) {
		if (!ghConfigured()) {
			ghSetStatus('请先填写 GitHub Token 和仓库信息', true);
			return Promise.resolve(false);
		}
		if (state.ghBusy) return Promise.resolve(false);
		var repo = trimStr(state.gh.repo).replace(/^https?:\/\/github\.com\//i, '').replace(/^\/+|\/+$/g, '');
		var branch = trimStr(state.gh.branch) || 'gh-pages';
		var fp = ghFilePath();
		var base = '/repos/' + repo + '/contents/' + fp;
		var putBody = function (sha) {
			var payload = {
				message: 'chore: 更新书签数据（pintree-exporter）',
				content: utf8ToBase64(json),
				branch: branch
			};
			if (sha) payload.sha = sha;
			return ghApi(base, {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(payload)
			});
		};
		state.ghBusy = true;
		updateGhUi();
		ghSetStatus('正在上传到 GitHub…');
		setStatus('正在上传到 GitHub…');

		function attempt(retry) {
			return ghApi(base + '?ref=' + encodeURIComponent(branch)).then(function (info) {
				return info && info.sha ? info.sha : null;
			}, function (err) {
				if (err.status === 404) return null; // 文件还不存在则新建
				throw err;
			}).then(putBody).catch(function (err) {
				// 远端文件刚被别人更新导致 sha 冲突 / 校验失败：重新取 sha 再试一次
				if (retry && (err.status === 409 || err.status === 422)) return attempt(false);
				throw err;
			});
		}

		return attempt(true).then(function (res) {
			var sha = res && res.commit && res.commit.sha ? String(res.commit.sha).slice(0, 7) : '';
			var msg = '已上传到 GitHub' + (sha ? '（commit ' + sha + '）' : '') + '，稍后自动重新部署';
			state.ghBusy = false;
			updateGhUi();
			ghSetStatus(msg);
			setStatus(msg);
			return true;
		}, function (err) {
			state.ghBusy = false;
			updateGhUi();
			var m = '上传失败：' + (err && err.message ? err.message : err);
			ghSetStatus(m, true);
			setStatus(m, true);
			return false;
		});
	}

	/* ---------- AI 整理（交给 ai.html，用笔记站免费 AI 生成简介+标签） ---------- */
	function buildAiQueue() {
		var data = buildData();
		if (!data) return [];
		var out = [];
		(function walk(nodes) {
			(nodes || []).forEach(function (n) {
				if (!n) return;
				if (n.type === 'link' || (n.url && !n.children)) {
					if (n.url) out.push({
						title: n.title || n.url,
						url: n.url,
						desc: n.desc || '',
						tags: Array.isArray(n.tags) ? n.tags.slice() : []
					});
				} else {
					walk(n.children);
				}
			});
		})(data);
		// 去重（同一网址只整理一次，导出时按网址回填所有重复项）
		var seen = {}, uniq = [];
		out.forEach(function (it) {
			var k = aiKeyOf(it.url);
			if (!k || seen[k]) return;
			seen[k] = 1;
			uniq.push(it);
		});
		return uniq;
	}

	aiBtn.addEventListener('click', function () {
		var queue = buildAiQueue();
		if (!queue.length) { setStatus('请先勾选要导出的书签文件夹', true); return; }
		var withDesc = queue.filter(function (x) { return x.desc; }).length;
		var withTags = queue.filter(function (x) { return x.tags && x.tags.length; }).length;
		if (withDesc === queue.length && withTags === queue.length) {
			setStatus('已选书签都已有简介和标签，无需再调用 AI', false);
			return;
		}
		try {
			chrome.storage.local.set({ [AI_QUEUE_KEY]: { createdAt: Date.now(), items: queue } }, function () {
				if (chrome.runtime && chrome.runtime.lastError) {
					setStatus('保存 AI 队列失败：' + chrome.runtime.lastError.message, true);
					return;
				}
				setStatus('待整理 ' + (queue.length - Math.min(withDesc, withTags)) + ' 条，正在打开 AI 整理页面…');
				chrome.tabs.create({ url: chrome.runtime.getURL('ai.html') });
			});
		} catch (e) {
			setStatus('打不开 AI 页面：' + (e && e.message ? e.message : e), true);
		}
	});

	/* ---------- GitHub 配置交互 ---------- */
	ghSetBtn.addEventListener('click', openGhModal);
	ghCloseBtn.addEventListener('click', closeGhModal);
	ghCancelBtn.addEventListener('click', closeGhModal);
	ghModal.addEventListener('click', function (e) { if (e.target === ghModal) closeGhModal(); });
	document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !ghModal.hidden) closeGhModal(); });
	ghSaveBtn.addEventListener('click', function () {
		saveGhFromInputs();
		closeGhModal();
		if (ghConfigured()) setStatus('GitHub 设置已保存' + (state.gh.auto ? '，导出时会自动上传' : ''));
	});
	ghTokenInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); ghSaveBtn.click(); } });

	ghPushBtn.addEventListener('click', function () {
		if (!ghConfigured()) {
			openGhModal();
			setStatus('请先填写 GitHub Token 并保存，之后就能一键更新到 GitHub', true);
			return;
		}
		whenOnlineReady(function () {
			var json = buildJSON();
			if (!json) { setStatus('请先勾选要导出的文件夹', true); return; }
			pushToGithub(json);
		});
	});

	/* ---------- 初始化 ---------- */
	function init() {
		renderTree();
		syncGhInputs();
		updateGhUi();
		loadOnlineMeta();
		chrome.bookmarks.getTree(function (tree) {
			if (!tree || !tree[0]) {
				treeEl.innerHTML = '<div class="tree-empty">读取书签失败：没有返回数据</div>';
				return;
			}
			state.tree = indexTree(tree[0], null);
			// 默认展开顶层容器（书签栏 / 其他书签 / 移动设备书签）
			(state.tree.children || []).forEach(function (c) {
				if (isFolder(c)) state.expanded[c.id] = true;
			});
			try {
				chrome.storage.local.get([STORE_KEY, GH_KEY, AI_KEY], function (res) {
					if (res && res[STORE_KEY]) restore(res[STORE_KEY]);
					if (res && res[GH_KEY]) restoreGh(res[GH_KEY]);
					if (res && res[AI_KEY] && typeof res[AI_KEY] === 'object') state.aiData = res[AI_KEY];
					rootNameInput.value = state.rootName;
					syncGhInputs();
					updateGhUi();
					renderTree();
					updateSummary();
				});
			} catch (e) {
				rootNameInput.value = state.rootName;
				renderTree();
				updateSummary();
			}
		});
	}

	init();
})();
