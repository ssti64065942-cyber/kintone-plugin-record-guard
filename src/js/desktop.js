(function (PLUGIN_ID) {
  'use strict';

  const config = kintone.plugin.app.getConfig(PLUGIN_ID) || {};

  function safeParse(str, fallback) {
    if (!str) return fallback;
    try {
      return JSON.parse(str);
    } catch (e) {
      return fallback;
    }
  }

  function escapeQueryValue(val) {
    return String(val).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  }

  function deepClone(v) {
    try {
      return JSON.parse(JSON.stringify(v));
    } catch (e) {
      return v;
    }
  }

  function equalValue(a, b) {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch (e) {
      return a === b;
    }
  }

  // ==========================================
  // 共通キャッシュ（フォーム定義）
  // ==========================================
  let formFieldsCache = null;
  const relatedAppFieldsCache = {};

  async function getFormFields() {
    if (formFieldsCache) return formFieldsCache;
    try {
      const resp = await kintone.api(kintone.api.url('/k/v1/app/form/fields', true), 'GET', {
        app: kintone.app.getId()
      });
      formFieldsCache = resp.properties || {};
    } catch (e) {
      formFieldsCache = {};
    }
    return formFieldsCache;
  }

  async function getRelatedAppFields(targetAppId) {
    const key = String(targetAppId);
    if (relatedAppFieldsCache[key]) return relatedAppFieldsCache[key];
    try {
      const resp = await kintone.api(kintone.api.url('/k/v1/app/form/fields', true), 'GET', {
        app: targetAppId
      });
      relatedAppFieldsCache[key] = resp.properties || {};
    } catch (e) {
      relatedAppFieldsCache[key] = {};
    }
    return relatedAppFieldsCache[key];
  }

  function formatWithFieldUnit(amount, fieldMeta) {
    const numStr = amount.toLocaleString();
    if (!fieldMeta || !fieldMeta.unit) return numStr;
    if (fieldMeta.unitPosition === 'BEFORE') {
      return `${fieldMeta.unit}${numStr}`;
    }
    return `${numStr} ${fieldMeta.unit}`;
  }

  // ==========================================
  // 設定値の読み込み
  // ==========================================
  // 1. 二重入力チェック
  const DUP_ENABLED = config.dupEnabled !== 'false' && Boolean(config.dupDateField && config.dupPropertyField);
  const DUP_DATE = config.dupDateField || '';
  const DUP_PROP = config.dupPropertyField || '';
  const DUP_ALWAYS_BLOCK = config.dupAlwaysBlock === 'true';
  const DUP_CRITERIA = safeParse(config.dupCriteria, []);
  const DUP_EXCLUSIONS = safeParse(config.dupExclusions, []);
  const DUP_EXISTING_EXCLUSIONS = safeParse(config.dupExistingExclusions, []);

  // 2. フィールドロック
  const LOCK_FIELDS = safeParse(config.lockFields, []);
  const LOCK_ENABLED = config.lockEnabled !== 'false' && LOCK_FIELDS.length > 0;
  const LOCK_ADMIN_USERS = (config.lockAdminUsers || '')
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const LOCK_SHOW_HIGHLIGHT = config.lockShowHighlight !== 'false';
  const LOCK_SHOW_NOTE = config.lockShowNote !== 'false';

  // 3. 関連レコード合計
  const REL_SETTINGS = safeParse(config.relSettings, []);
  const REL_ENABLED = config.relEnabled !== 'false' && REL_SETTINGS.length > 0;

  // ==========================================
  // 機能1: 二重入力チェック ヘルパー
  // ==========================================
  const RT_BANNER_ID = 'prg-duplicate-check-banner';
  let rtSeq = 0;

  function matchExclusionRule(rec, rule) {
    if (!rec || !rec[rule.field]) return false;
    const raw = rec[rule.field].value;
    const type = rec[rule.field].type;
    let val;
    let cmp = rule.value;

    if (type === 'NUMBER' || type === 'CALC') {
      val = parseFloat(raw);
      cmp = parseFloat(rule.value);
      if (isNaN(val) || isNaN(cmp)) return false;
    } else {
      val = String(raw === null || raw === undefined ? '' : raw);
    }

    switch (rule.operator) {
      case '==':
        return val === cmp;
      case '!=':
        return val !== cmp;
      case 'includes':
        return String(val).includes(String(rule.value));
      case 'not_includes':
        return !String(val).includes(String(rule.value));
      default:
        return false;
    }
  }

  function matchCompareRule(fieldVal, compareVal, operator) {
    switch (operator) {
      case '==':
        return fieldVal === compareVal;
      case '!=':
        return fieldVal !== compareVal;
      case '>':
        return fieldVal > compareVal;
      case '>=':
        return fieldVal >= compareVal;
      case '<':
        return fieldVal < compareVal;
      case '<=':
        return fieldVal <= compareVal;
      default:
        return false;
    }
  }

  function clearDupBanner() {
    const old = document.getElementById(RT_BANNER_ID);
    if (old) old.remove();
  }

  function showDupBanner(dateValue, existingRecords) {
    clearDupBanner();
    const host = kintone.app.record.getHeaderMenuSpaceElement();
    if (!host) return;

    const appId = kintone.app.getId();
    const banner = document.createElement('div');
    banner.id = RT_BANNER_ID;
    banner.className = 'prg-dup-banner';

    const mainLine = document.createElement('div');
    mainLine.textContent = `⚠ この物件の ${dateValue} は既にレコード登録されています。新規登録・保存はできません。`;

    const subLine = document.createElement('div');
    subLine.className = 'prg-dup-banner-sub';
    subLine.appendChild(document.createTextNode('登録済み： '));

    existingRecords.forEach((r) => {
      const a = document.createElement('a');
      a.href = `${location.origin}/k/${appId}/show#record=${r.$id.value}`;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = `レコード番号 ${r.$id.value}`;
      subLine.appendChild(a);
    });

    subLine.appendChild(document.createTextNode('（クリックで確認）／ 日付か物件を変更してください。'));

    banner.appendChild(mainLine);
    banner.appendChild(subLine);
    host.appendChild(banner);
  }

  async function runRealtimeDupCheck(record, selfId) {
    if (!DUP_ENABLED || !DUP_ALWAYS_BLOCK) return;
    const mySeq = ++rtSeq;
    const dateVal = record[DUP_DATE]?.value;
    const propVal = record[DUP_PROP]?.value;

    if (!dateVal || propVal === '' || propVal === null || propVal === undefined) {
      clearDupBanner();
      return;
    }

    if (DUP_EXCLUSIONS.some((rule) => matchExclusionRule(record, rule))) {
      clearDupBanner();
      return;
    }

    try {
      const fields = [...new Set(['$id', ...DUP_EXISTING_EXCLUSIONS.map((r) => r.field)])];
      const query = `${DUP_DATE} = "${escapeQueryValue(dateVal)}" and ${DUP_PROP} = "${escapeQueryValue(propVal)}"`;
      const resp = await kintone.api(kintone.api.url('/k/v1/records', true), 'GET', {
        app: kintone.app.getId(),
        query,
        fields
      });
      if (mySeq !== rtSeq) return;

      const existing = resp.records.filter(
        (r) =>
          String(r.$id.value) !== String(selfId || '') &&
          !DUP_EXISTING_EXCLUSIONS.some((rule) => matchExclusionRule(r, rule))
      );

      if (existing.length > 0) showDupBanner(dateVal, existing);
      else clearDupBanner();
    } catch (err) {
      console.error('二重入力チェック(リアルタイム)エラー:', err);
    }
  }

  async function runSubmitDupCheck(event) {
    if (!DUP_ENABLED) return event;

    const record = event.record;
    const dateVal = record[DUP_DATE]?.value;
    const propVal = record[DUP_PROP]?.value;
    if (!dateVal || propVal === '' || propVal === null || propVal === undefined) {
      return event;
    }

    // 0. 空値の自動補完
    DUP_CRITERIA.forEach((rule) => {
      if (rule.fill && record[rule.field]) {
        const val = record[rule.field].value;
        if (val === '' || val === null || val === undefined) {
          record[rule.field].value = rule.value;
        }
      }
    });

    // 1. 入力レコード除外評価
    if (DUP_EXCLUSIONS.some((rule) => matchExclusionRule(record, rule))) {
      return event;
    }

    // 2. アクティブルールの抽出
    const activeRules = [];
    DUP_CRITERIA.forEach((rule) => {
      if (!record[rule.field]) return;
      const rawVal = record[rule.field].value;
      const fieldType = record[rule.field].type;
      let fieldVal;
      let compareVal;

      if (fieldType === 'NUMBER' || fieldType === 'CALC') {
        fieldVal = parseFloat(rawVal);
        compareVal = parseFloat(rule.value);
        if (isNaN(fieldVal)) {
          if (rule.lock) {
            activeRules.push({ rule, currentVal: rawVal || '', fieldType, isMeetingCriteria: false });
          }
          return;
        }
      } else {
        fieldVal = rawVal || '';
        compareVal = rule.value;
      }

      const isMeetingCriteria = matchCompareRule(fieldVal, compareVal, rule.operator);
      if (isMeetingCriteria || rule.lock) {
        activeRules.push({ rule, currentVal: fieldVal, fieldType, isMeetingCriteria });
      }
    });

    if (activeRules.length === 0 && !DUP_ALWAYS_BLOCK) {
      return event;
    }

    // 3. 既存レコード検索
    const query = `${DUP_DATE} = "${escapeQueryValue(dateVal)}" and ${DUP_PROP} = "${escapeQueryValue(propVal)}"`;
    const reqFields = [
      ...new Set(['$id', ...DUP_CRITERIA.map((r) => r.field), ...DUP_EXISTING_EXCLUSIONS.map((r) => r.field)])
    ];

    try {
      const resp = await kintone.api(kintone.api.url('/k/v1/records', true), 'GET', {
        app: kintone.app.getId(),
        query,
        fields: reqFields
      });

      const targetRecords = resp.records.filter(
        (existing) => !DUP_EXISTING_EXCLUSIONS.some((rule) => matchExclusionRule(existing, rule))
      );

      let hasError = false;

      activeRules.forEach((active) => {
        const rule = active.rule;
        const fieldCode = rule.field;

        // A. 変更禁止チェック
        if (rule.lock) {
          const firstWithVal = targetRecords.find((r) => {
            const v = r[fieldCode]?.value;
            return v !== '' && v !== null && v !== undefined;
          });
          if (firstWithVal) {
            const regVal = firstWithVal[fieldCode].value;
            if (String(active.currentVal) !== String(regVal)) {
              record[fieldCode].error = `この項目は「変更禁止」に設定されています。登録済みの値（${regVal}）以外に変更することはできません。`;
              hasError = true;
              return;
            }
          }
        }

        // B. 詳細重複チェック（自分以外）
        if (active.isMeetingCriteria) {
          const conflict = targetRecords.find((existing) => {
            if (event.type === 'app.record.edit.submit' && String(existing.$id.value) === String(event.recordId)) {
              return false;
            }
            const raw = existing[fieldCode]?.value;
            let exVal;
            let cmpVal;
            if (active.fieldType === 'NUMBER' || active.fieldType === 'CALC') {
              exVal = parseFloat(raw);
              cmpVal = parseFloat(rule.value);
              if (isNaN(exVal)) return false;
            } else {
              exVal = raw || '';
              cmpVal = rule.value;
            }
            return matchCompareRule(exVal, cmpVal, rule.operator);
          });

          if (conflict) {
            record[fieldCode].error = `同じ日付・物件で既に重複する値（${rule.value}）が登録されています。(レコード番号: ${conflict.$id.value})`;
            hasError = true;
          }
        }
      });

      // C. 日付×物件の強制重複チェック
      if (DUP_ALWAYS_BLOCK) {
        const isCreate = event.type === 'app.record.create.submit';
        const conflictGeneric = targetRecords.find((existing) => {
          if (!isCreate && String(existing.$id.value) === String(event.recordId)) return false;
          return true;
        });

        if (conflictGeneric) {
          const msg = `同じ日付・物件のレコードが既に登録されています。(レコード番号: ${conflictGeneric.$id.value})`;
          record[DUP_DATE].error = msg;
          record[DUP_PROP].error = msg;
          hasError = true;
        }
      }

      if (hasError) {
        event.error = '入力内容に問題（重複または変更禁止違反）があります。内容を確認してください。';
      }
    } catch (err) {
      console.error('二重入力チェックエラー:', err);
      alert('重複・変更禁止チェック処理中にエラーが発生しました。');
    }

    return event;
  }

  // ==========================================
  // 機能2: フィールドロック ヘルパー
  // ==========================================
  let initialLockedValues = {};

  function isLockAdmin() {
    let user = null;
    try {
      user = kintone.getLoginUser();
    } catch (e) {
      return false;
    }
    if (!user || LOCK_ADMIN_USERS.length === 0) return false;
    const ids = [user.code, user.email, user.name].filter(Boolean);
    return ids.some((id) => LOCK_ADMIN_USERS.includes(id));
  }

  function clearLockHighlights() {
    document.querySelectorAll('.prg-lock-highlight').forEach((n) => n.classList.remove('prg-lock-highlight'));
    document.querySelectorAll('.prg-lock-note').forEach((n) => n.remove());
  }

  function findFieldWrapper(fieldEl) {
    let w = fieldEl;
    for (let i = 0; i < 10 && w; i++) {
      if (
        w.classList &&
        (w.classList.contains('control-gaia') ||
          w.classList.contains('field-gaia') ||
          w.classList.contains('control-field-gaia'))
      ) {
        return w;
      }
      w = w.parentElement;
    }
    return fieldEl;
  }

  function applyFieldReadOnlyAndHighlight(fieldCodes) {
    fieldCodes.forEach((code) => {
      let fieldEl = null;
      try {
        fieldEl = kintone.app.record.getFieldElement(code);
      } catch (e) {}
      if (!fieldEl) {
        fieldEl = document.querySelector(`[data-field-code="${code.replace(/"/g, '\\"')}"]`);
      }
      if (!fieldEl) return;

      // 入力要素を読み取り専用化
      fieldEl.querySelectorAll('input, textarea, select').forEach((input) => {
        const tag = input.tagName.toLowerCase();
        if (tag === 'input' || tag === 'textarea') {
          input.readOnly = true;
          input.style.cursor = 'not-allowed';
        } else if (tag === 'select') {
          input.disabled = true;
          input.style.cursor = 'not-allowed';
        }
        if (!input.dataset.prgLocked) {
          input.dataset.prgLocked = '1';
          input.addEventListener('keydown', (e) => e.preventDefault());
          input.addEventListener('paste', (e) => e.preventDefault());
          input.addEventListener('drop', (e) => e.preventDefault());
        }
      });

      fieldEl.querySelectorAll('button, .gaia-argoui-lookup, .lookup-button').forEach((btn) => {
        btn.disabled = true;
        btn.style.pointerEvents = 'none';
        btn.style.opacity = '0.5';
      });

      // ハイライト & 注釈
      if (LOCK_SHOW_HIGHLIGHT) {
        const wrapper = findFieldWrapper(fieldEl);
        wrapper.classList.add('prg-lock-highlight');

        if (LOCK_SHOW_NOTE) {
          const labelNode = wrapper.querySelector('.control-label-gaia, .field-label, .control-label');
          if (labelNode && labelNode.parentElement && !labelNode.parentElement.querySelector('.prg-lock-note')) {
            const note = document.createElement('div');
            note.className = 'prg-lock-note';
            note.textContent = '(編集できません)';
            labelNode.parentElement.appendChild(note);
          }
        }
      }
    });
  }

  function runSubmitLockCheck(event) {
    if (!LOCK_ENABLED || isLockAdmin()) return { blocked: false };

    const record = event.record || {};
    const changed = [];
    LOCK_FIELDS.forEach((code) => {
      if (!record[code]) return;
      if (!equalValue(record[code].value, initialLockedValues[code])) {
        changed.push(code);
      }
    });

    if (changed.length > 0) {
      const readable = changed.map((c) => (formFieldsCache && formFieldsCache[c] ? formFieldsCache[c].label : c));
      event.error = '以下のフィールドは編集できません（管理者のみ編集可）:\n' + readable.join(', ');
      setTimeout(() => applyFieldReadOnlyAndHighlight(changed), 100);
      return { blocked: true };
    }
    return { blocked: false };
  }

  // ==========================================
  // 機能3: 関連レコード合計表示 ヘルパー（API全件集計＋単位自動判定＋DOMフォールバック）
  // ==========================================
  async function fetchRelatedTotalsViaApi(record, relatedFieldCode, sumFields) {
    const selfFields = await getFormFields();
    const refTable = selfFields[relatedFieldCode]?.referenceTable;
    if (!refTable || !refTable.relatedApp?.app || !refTable.condition) {
      return null;
    }

    const relatedAppId = refTable.relatedApp.app;
    const relatedFieldsMeta = await getRelatedAppFields(relatedAppId);
    const selfKeyVal = record[refTable.condition.field]?.value;

    const totals = {};
    sumFields.forEach((f) => {
      totals[f.code] = 0;
    });

    if (selfKeyVal === '' || selfKeyVal === null || selfKeyVal === undefined) {
      return { totals, totalCount: 0, relatedFieldsMeta };
    }

    const relKeyField = refTable.condition.relatedField;
    const relKeyType = relatedFieldsMeta[relKeyField]?.type || '';
    const escapedVal = escapeQueryValue(selfKeyVal);
    const IN_TYPES = ['DROP_DOWN', 'RADIO_BUTTON', 'CHECK_BOX', 'MULTI_SELECT'];
    const keyCond = IN_TYPES.includes(relKeyType)
      ? `${relKeyField} in ("${escapedVal}")`
      : `${relKeyField} = "${escapedVal}"`;

    const baseQuery = refTable.filterCond ? `(${keyCond}) and (${refTable.filterCond})` : keyCond;
    const reqFields = [...new Set(['$id', ...sumFields.map((f) => f.code)])];

    let lastId = 0;
    const limit = 500;
    let totalCount = 0;

    while (true) {
      const fullQuery = `(${baseQuery}) and $id > ${lastId} order by $id asc limit ${limit}`;
      const resp = await kintone.api(kintone.api.url('/k/v1/records', true), 'GET', {
        app: relatedAppId,
        query: fullQuery,
        fields: reqFields
      });

      resp.records.forEach((rec) => {
        totalCount++;
        sumFields.forEach((f) => {
          const val = parseFloat(rec[f.code]?.value) || 0;
          totals[f.code] += val;
        });
      });

      if (resp.records.length < limit) break;
      lastId = resp.records[resp.records.length - 1].$id.value;
    }

    return { totals, totalCount, relatedFieldsMeta };
  }

  function appendSummaryRowToTable(table, sumFields, relatedFieldCode, apiResult) {
    if (!table) return false;
    const tbody = table.querySelector('tbody');
    if (!tbody) return false;

    const sanitized = relatedFieldCode.replace(/[^a-zA-Z0-9]/g, '_');
    if (tbody.querySelector(`.prg-rel-summary-row-${sanitized}`)) return true;

    const headers = table.querySelectorAll('thead th');
    if (headers.length === 0) return false;

    const columnIndexes = {};
    headers.forEach((th, index) => {
      const text = th.textContent.trim();
      sumFields.forEach((f) => {
        if (text === f.label || text.includes(f.label)) {
          columnIndexes[f.code] = index;
        }
      });
    });

    const colValues = Object.values(columnIndexes);
    if (colValues.length === 0) return false;

    let totals;
    let relatedFieldsMeta = null;
    let labelText = '合計:';

    if (apiResult) {
      totals = apiResult.totals;
      relatedFieldsMeta = apiResult.relatedFieldsMeta;
      labelText = `合計 (全${apiResult.totalCount}件):`;
    } else {
      totals = {};
      sumFields.forEach((f) => {
        totals[f.code] = 0;
      });
      tbody.querySelectorAll('tr:not(.prg-rel-summary-row)').forEach((row) => {
        const cells = row.querySelectorAll('td');
        sumFields.forEach((f) => {
          const idx = columnIndexes[f.code];
          if (idx !== undefined && cells[idx]) {
            const numStr = cells[idx].textContent.trim().replace(/[,円台¥￥\s]/g, '');
            totals[f.code] += parseFloat(numStr) || 0;
          }
        });
      });
    }

    const summaryRow = document.createElement('tr');
    summaryRow.className = `prg-rel-summary-row prg-rel-summary-row-${sanitized}`;

    const firstColspan = Math.max(1, Math.min(...colValues));
    const labelTd = document.createElement('td');
    labelTd.colSpan = firstColspan;
    labelTd.textContent = labelText;
    summaryRow.appendChild(labelTd);

    for (let i = firstColspan; i < headers.length; i++) {
      const td = document.createElement('td');
      const matched = sumFields.find((f) => columnIndexes[f.code] === i);
      if (matched) {
        const fieldMeta = relatedFieldsMeta ? relatedFieldsMeta[matched.code] : null;
        td.textContent = formatWithFieldUnit(totals[matched.code], fieldMeta);
      }
      summaryRow.appendChild(td);
    }

    tbody.appendChild(summaryRow);
    return true;
  }

  async function findAndRenderRelatedSummary(record, setting, cachedApiResult) {
    const code = setting.relatedFieldCode;
    const sumFields = setting.sumFields || [];
    if (!code || sumFields.length === 0) return;

    // 方法1: data-field-code
    const directEl = document.querySelector(`[data-field-code="${code.replace(/"/g, '\\"')}"]`);
    if (directEl) {
      const tbl = directEl.querySelector('table');
      if (tbl && appendSummaryRowToTable(tbl, sumFields, code, cachedApiResult)) return;
    }

    // 方法2: フォーム定義ラベルから探索
    const fieldsMeta = await getFormFields();
    const fieldLabel = fieldsMeta[code]?.label;
    if (fieldLabel) {
      const labels = document.querySelectorAll('.control-label-gaia, .label, [class*="label"]');
      for (const lbl of labels) {
        if (lbl.textContent.trim() !== fieldLabel) continue;
        const candidates = [
          lbl.closest('.field-outer-gaia'),
          lbl.closest('.field-container'),
          lbl.closest('[class*="field"]'),
          lbl.parentElement,
          lbl.parentElement?.parentElement,
          lbl.parentElement?.parentElement?.parentElement
        ];
        for (const p of candidates) {
          const tbl = p?.querySelector('table');
          if (tbl && appendSummaryRowToTable(tbl, sumFields, code, cachedApiResult)) return;
        }
      }
    }
  }

  function scheduleRelatedSummaries(record) {
    if (!REL_ENABLED) return;

    // 各関連レコード一覧の集計値をREST APIで1回だけ取得し、テーブル描画を待って反映
    REL_SETTINGS.forEach((s) => {
      fetchRelatedTotalsViaApi(record, s.relatedFieldCode, s.sumFields || [])
        .catch((err) => {
          console.warn('関連レコードAPI集計フォールバック:', s.relatedFieldCode, err);
          return null;
        })
        .then((apiResult) => {
          [400, 1200, 2400].forEach((delay) => {
            setTimeout(() => {
              findAndRenderRelatedSummary(record, s, apiResult);
            }, delay);
          });
        });
    });
  }

  // ==========================================
  // イベント登録（すべて競合しないよう統合）
  // ==========================================

  // 1. 作成・編集画面表示（同期 return でルックアップコピーを阻害しない）
  kintone.events.on(['app.record.create.show', 'app.record.edit.show'], function (event) {
    // フィールドロック
    if (LOCK_ENABLED) {
      clearLockHighlights();
      if (!isLockAdmin()) {
        initialLockedValues = {};
        const record = event.record || {};
        LOCK_FIELDS.forEach((code) => {
          if (record[code]) {
            initialLockedValues[code] = deepClone(record[code].value);
            // kintone標準の disabled = true を即時適用（編集タイムラグをゼロにする）
            record[code].disabled = true;
          }
        });
        getFormFields(); // ラベル参照用に事前ロード
        setTimeout(() => applyFieldReadOnlyAndHighlight(LOCK_FIELDS), 300);
      }
    }

    // 二重入力チェック（リアルタイム警告）
    if (DUP_ENABLED && DUP_ALWAYS_BLOCK) {
      clearDupBanner();
      const selfId = event.type === 'app.record.edit.show' ? event.recordId : null;
      runRealtimeDupCheck(event.record, selfId);
    }

    return event;
  });

  // 2. 日付・物件変更時（リアルタイム重複警告・同期 return）
  if (DUP_ENABLED && DUP_ALWAYS_BLOCK) {
    const changeEvents = [
      `app.record.create.change.${DUP_DATE}`,
      `app.record.edit.change.${DUP_DATE}`,
      `app.record.create.change.${DUP_PROP}`,
      `app.record.edit.change.${DUP_PROP}`
    ];
    kintone.events.on(changeEvents, function (event) {
      const selfId = event.type.includes('.edit.') ? event.recordId : null;
      runRealtimeDupCheck(event.record, selfId);
      return event;
    });
  }

  // 3. 保存時（フィールドロック → 二重入力チェックの順で統合評価）
  kintone.events.on(['app.record.create.submit', 'app.record.edit.submit'], async function (event) {
    if (LOCK_ENABLED) {
      await getFormFields();
      const lockRes = runSubmitLockCheck(event);
      if (lockRes.blocked) {
        return event;
      }
    }

    if (DUP_ENABLED) {
      await runSubmitDupCheck(event);
    }

    return event;
  });

  // 4. 詳細画面表示（関連レコード合計表示）
  kintone.events.on('app.record.detail.show', function (event) {
    scheduleRelatedSummaries(event.record);
    return event;
  });
})(kintone.$PLUGIN_ID);
