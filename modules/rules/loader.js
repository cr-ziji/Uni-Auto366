const moduleLog = require('../logging').create('规则');
const fs = require('fs-extra');
const path = require('path');
const crypto = require('crypto');
const { isMobile } = require('../app/platform');

function generateId(name) {
  return crypto.createHash('md5').update(name).digest('hex');
}

// 规则集 id 需带上平台前缀，否则手机版/电脑版同名（内容不同）的规则集会生成相同 id。
function rulesetIdFor(name, platform) {
  return generateId(platform ? `${platform}:${name}` : name);
}

class RulesLoader {
  constructor(appPath) {
    this.appPath = appPath || process.cwd();
    this.rulesetsDir = path.join(this.appPath, 'rulesets');
  }

  async loadBuiltinRulesets(rulesManager) {
    try {
      if (rulesManager.loadError) {
        moduleLog.error('原规则文件读取失败，跳过内置规则写入，避免覆盖用户数据');
        return;
      }
      // 清理重构前遗留的 platform 为空的内置规则集（旧版未按平台区分，否则会与新分平台规则集重复）。
      this._cleanupLegacyBuiltins(rulesManager);
      await this._ensureAnswerRuleset(rulesManager);

      if (!fs.existsSync(this.rulesetsDir)) {
        moduleLog.log('内置规则集目录不存在:', this.rulesetsDir);
        return;
      }

      const folders = this._findRulesetFolders();

      for (const { folderName, folderPath, platform: folderPlatform } of folders) {
        const rulesetJsonPath = path.join(folderPath, 'ruleset.json');
        const rulesJsonPath = path.join(folderPath, `${folderName}.json`);

        if (!fs.existsSync(rulesetJsonPath) || !fs.existsSync(rulesJsonPath)) {
          moduleLog.log(`跳过不完整的规则集: ${folderName}`);
          continue;
        }

        try {
          const rulesetInfo = JSON.parse(fs.readFileSync(rulesetJsonPath, 'utf-8'));
          const builtinVersion = rulesetInfo.version || 0;
          // 平台归属：优先 ruleset.json 里的 platform 字段，其次目录（rulesets/mobile|desktop）。
          const platform = rulesetInfo.platform || folderPlatform || null;

          const currentRulesets = rulesManager.getRules();
          const existingRuleset = currentRulesets.find(rs =>
            rs.isBuiltin && rs.name === rulesetInfo.name && (rs.platform || null) === platform
          );

          const localVersion = existingRuleset ? (existingRuleset.version || 0) : -1;

          if (existingRuleset && localVersion >= builtinVersion) {
            this.rebaseBuiltinPaths(existingRuleset, folderPath, rulesManager);
            moduleLog.log(`内置规则集版本一致，跳过: ${rulesetInfo.name} (${platform || '通用'} v${localVersion})`);
            continue;
          }

          const needUpdate = existingRuleset && localVersion < builtinVersion;
          if (needUpdate) {
            moduleLog.log(`内置规则集版本更新: ${rulesetInfo.name} v${localVersion} -> v${builtinVersion}`);
          }

          let rulesData = JSON.parse(fs.readFileSync(rulesJsonPath, 'utf-8'));

          rulesData = rulesData.map(rule => {
            for (const field of ['zipImplant', 'injectScript', 'newContentFile']) {
              if (rule[field]) {
                rule[field] = this._resolveRuleAsset(folderPath, rule[field], rulesetInfo.name, rule.name, field);
              }
            }
            if (Array.isArray(rule.injectScripts)) {
              rule.injectScripts = rule.injectScripts.map(value =>
                this._resolveRuleAsset(folderPath, value, rulesetInfo.name, rule.name, 'injectScripts')
              );
            }
            return rule;
          });

          const hasInjectionRules = rulesData.some(rule =>
            rule.type === 'zip-implant' || rule.type === 'zip-implant-dynamic'
          );
          const autoCompatible = !hasInjectionRules;
          const finalCompatible = rulesetInfo.compatible !== undefined
            ? rulesetInfo.compatible
            : autoCompatible;

          const rulesetId = existingRuleset ? existingRuleset.id : rulesetIdFor(rulesetInfo.name, platform);

          const rules = rulesData.map(rule => {
            const { groupId, isGroup, ...ruleData } = rule;
            const previous = existingRuleset?.rules?.find(item => item.id === generateId(rule.name) || item.name === rule.name);
            return {
              ...ruleData,
              id: generateId(rule.name),
              isBuiltin: true,
              enabled: previous ? previous.enabled !== false : rule.enabled !== false,
              createdAt: rule.createdAt || new Date().toISOString(),
              updatedAt: rule.updatedAt || new Date().toISOString()
            };
          });

          const preservedEnabled = existingRuleset ? existingRuleset.enabled : false;

          const newRuleset = {
            id: rulesetId,
            name: rulesetInfo.name,
            description: rulesetInfo.description,
            platform,
            isBuiltin: true,
            enabled: preservedEnabled,
            compatible: finalCompatible,
            version: builtinVersion,
            createdAt: existingRuleset ? existingRuleset.createdAt : new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            rules: rules
          };

          let updatedRulesets;
          if (existingRuleset) {
            updatedRulesets = rulesManager.getRules().map(rs =>
              rs.id === existingRuleset.id ? newRuleset : rs
            );
          } else {
            updatedRulesets = rulesManager.getRules();
            const isNewRulesetCompatible = rulesetInfo.compatible !== undefined ? rulesetInfo.compatible : false;
            if (newRuleset.enabled && !isNewRulesetCompatible) {
              updatedRulesets = updatedRulesets.map(rs => {
                if (rs.compatible === false && rs.enabled) {
                  moduleLog.log(`关闭不兼容规则集: ${rs.name}`);
                  return { ...rs, enabled: false };
                }
                return rs;
              });
            }
            updatedRulesets = [...updatedRulesets, newRuleset];
          }

          if (!rulesManager.saveRules(updatedRulesets)) throw new Error('规则保存失败');

          const action = needUpdate ? '更新' : '导入';
          moduleLog.log(`成功${action}内置规则集: ${rulesetInfo.name} v${builtinVersion} (${rules.length} 个规则)`);
        } catch (error) {
          moduleLog.error(`导入规则集 ${folderName} 失败:`, error);
        }
      }

      moduleLog.log('内置规则集导入完成');
    } catch (error) {
      moduleLog.error('导入内置规则集失败:', error);
    }
  }

  /**
   * 枚举内置规则集目录。
   *
   * 规则集按平台分目录存放（`rulesets/mobile/`、`rulesets/desktop/`），这里
   * 递归收集每个规则集子目录；同时兼容旧版直接放在 `rulesets/` 下的扁平结构。
   * 返回的 `folderName` 仍等于 `<文件夹名>.json` 的名称。
   */
  _findRulesetFolders() {
    const result = [];
    if (!fs.existsSync(this.rulesetsDir)) return result;
    const entries = fs.readdirSync(this.rulesetsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const entryPath = path.join(this.rulesetsDir, entry.name);
      if (entry.name === 'mobile' || entry.name === 'desktop') {
        for (const sub of fs.readdirSync(entryPath, { withFileTypes: true })) {
          if (!sub.isDirectory()) continue;
          const subPath = path.join(entryPath, sub.name);
          if (fs.existsSync(path.join(subPath, 'ruleset.json'))) {
            result.push({ folderName: sub.name, folderPath: subPath, platform: entry.name });
          }
        }
      } else if (fs.existsSync(path.join(entryPath, 'ruleset.json'))) {
        result.push({ folderName: entry.name, folderPath: entryPath, platform: null });
      }
    }
    return result;
  }

  /**
   * 删除重构前遗留的 platform 为空的内置规则集。
   *
   * 这些规则集是目录重组之前导入的（当时 ruleset.json 无 platform、id 用纯 name
   * 生成），与现在按平台区分的新规则集（含「内置-答案获取」）会重复，先清掉，
   * 再由 loadBuiltinRulesets 按新目录重新导入。用户手动创建的规则集不受影响。
   */
  _cleanupLegacyBuiltins(rulesManager) {
    const all = rulesManager.getRules();
    const legacy = all.filter(rs => rs.isBuiltin && !rs.platform);
    if (legacy.length === 0) return;
    const remaining = all.filter(rs => !(rs.isBuiltin && !rs.platform));
    if (rulesManager.saveRules(remaining)) {
      moduleLog.log(`清理 ${legacy.length} 个旧版无平台信息的内置规则集`);
    }
  }

  /**
   * Rewrites a rule asset reference to its absolute path inside the rule set.
   *
   * Remote URLs and already absolute paths are returned untouched. A relative
   * reference that does not resolve to a file keeps its original value, but it
   * is reported: such a rule stays enabled in the UI while `injection/` skips
   * it (`if (!await fs.pathExists(rule.zipImplant)) continue;`), so the user
   * only saw "the rule does nothing" with no hint about the real cause.
   */
  _resolveRuleAsset(folderPath, value, rulesetName, ruleName, field) {
    if (typeof value !== 'string' || !value || /^https?:/i.test(value) || path.isAbsolute(value)) {
      return value;
    }
    const candidate = path.join(folderPath, value);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
    moduleLog.warn(`规则集「${rulesetName}」的规则「${ruleName}」引用了不存在的文件: ${value} (${field})`);
    return value;
  }

  rebaseBuiltinPaths(ruleset, folderPath, rulesManager) {
    let changed = false;
    const marker = '/rulesets/' + path.basename(folderPath) + '/';
    const rebase = value => {
      if (typeof value !== 'string' || /^https?:/i.test(value)) return value;
      const normalized = value.replace(/\\/g, '/');
      const position = normalized.lastIndexOf(marker);
      // Only relocate bundled assets. Custom absolute paths are not replaced.
      if (position < 0) return value;
      const target = path.resolve(folderPath, normalized.slice(position + marker.length));
      if (!target.startsWith(path.resolve(folderPath) + path.sep) || !fs.existsSync(target) || target === value) return value;
      changed = true;
      return target;
    };
    for (const rule of ruleset.rules || []) {
      for (const key of ['zipImplant', 'injectScript', 'newContentFile']) if (rule[key]) rule[key] = rebase(rule[key]);
      if (Array.isArray(rule.injectScripts)) rule.injectScripts = rule.injectScripts.map(rebase);
    }
    if (changed && !rulesManager.saveRules()) throw new Error('内置资源路径更新保存失败');
  }

  async _ensureAnswerRuleset(rulesManager) {
    // 答案获取功能手机版/电脑版各需要一个宿主规则集，名字相同但平台不同、id 不同。
    // 两个规则集都 incompatible（compatible: false），不能同时开启，只启用本机平台对应的那个。
    const nativePlatform = isMobile ? 'mobile' : 'desktop';
    const platforms = ['mobile', 'desktop'];
    let added = 0;
    let fixed = 0;
    let updated = rulesManager.getRules();

    // 清理旧版 platform 为空的「内置-答案获取」残留，避免与新分平台规则集重复。
    const legacyCount = updated.filter(rs => rs.isBuiltin && rs.name === '内置-答案获取' && !rs.platform).length;
    if (legacyCount > 0) {
      updated = updated.filter(rs => !(rs.isBuiltin && rs.name === '内置-答案获取' && !rs.platform));
    }

    for (const platform of platforms) {
      const shouldEnable = platform === nativePlatform;
      const existing = updated.find(rs =>
        rs.isBuiltin && rs.name === '内置-答案获取' && rs.platform === platform
      );

      if (existing) {
        // 已存在：修正「非本机平台却开启」的脏状态（两个不兼容规则集同时开）。
        if (!shouldEnable && existing.enabled) {
          existing.enabled = false;
          existing.updatedAt = new Date().toISOString();
          fixed += 1;
        }
        continue;
      }

      updated = [...updated, {
        id: rulesetIdFor('内置-答案获取', platform),
        name: '内置-答案获取',
        platform,
        description: '程序内置的空规则集，仅用于答案获取功能',
        isBuiltin: true,
        enabled: shouldEnable,
        compatible: false,
        version: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        rules: []
      }];
      added += 1;
    }

    if (added > 0 || legacyCount > 0 || fixed > 0) {
      if (!rulesManager.saveRules(updated)) throw new Error('内置答案规则保存失败');
      moduleLog.log(`内置答案规则集就绪 (本机平台: ${nativePlatform === 'mobile' ? '手机版' : '电脑版'}，本次新增 ${added} 个、修正 ${fixed} 个)`);
    }
  }
}

module.exports = RulesLoader;
