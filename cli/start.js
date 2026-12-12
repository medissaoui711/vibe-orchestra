#!/usr/bin/env node
'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { createInterface } = require('node:readline/promises');
const { stdin, stdout } = require('node:process');
const { runInit } = require('./init');

function escapeRegExp(value) {
  return value.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
}

function extractField(manifest, label) {
  const match = manifest.match(new RegExp('^\\s*-\\s*\\*\\*' + escapeRegExp(label) + ':\\*\\*\\s*(.*?)\\s*$', 'm'));
  if (!match) return '';
  const tick = String.fromCharCode(96);
  const value = match[1].trim();
  return value.charCodeAt(0) === 96 && value.charCodeAt(value.length - 1) === 96 ? value.slice(1, -1) : value;
}

function parseStage(manifest) {
  const match = manifest.match(/^\s*-\s*\*\*المرحلة الحالية:\*\*\s*([A-Z][A-Z0-9_-]*)\s*$/m);
  return match ? match[1] : '';
}

function extractSkills(manifest) {
  const header = '- **Skills المختارة:**';
  const headerIndex = manifest.indexOf(header);
  if (headerIndex < 0) return [];
  const lines = manifest.slice(headerIndex + header.length).split(/\r?\n/);
  const skills = [];
  for (const line of lines) {
    if (/^\s*-\s*\*\*/.test(line)) break;
    const item = line.match(/^\s*-\s*(.*?)\s*$/);
    if (!item) continue;
    const value = item[1].trim();
    const unquoted = value.charCodeAt(0) === 96 && value.charCodeAt(value.length - 1) === 96
      ? value.slice(1, -1)
      : value;
    if (unquoted && unquoted !== 'لا توجد Skills محددة') skills.push(unquoted);
  }
  return skills;
}
async function createPromptSession(input, output) {
  let readline = null;
  let answers = null;
  let index = 0;

  if (!input.isTTY) {
    if (typeof input[Symbol.asyncIterator] !== 'function') {
      throw new Error('تعذر قراءة مدخلات CLI غير التفاعلية.');
    }
    let raw = '';
    for await (const chunk of input) raw += chunk.toString();
    answers = raw.split(/\r?\n/);
    if (answers.at(-1) === '') answers.pop();
  } else {
    readline = createInterface({ input, output });
  }

  return {
    async ask(prompt, allowEof = false) {
      if (readline) {
        try {
          return await readline.question(prompt);
        } catch (error) {
          if (allowEof && (error.code === 'ERR_USE_AFTER_CLOSE' || /closed/i.test(error.message))) return null;
          throw error;
        }
      }
      output.write(prompt + '\n');
      if (index >= answers.length) {
        if (allowEof) return null;
        throw new Error('انتهت المدخلات قبل اكتمال أسئلة DEFINE.');
      }
      return answers[index++];
    },
    close() {
      readline?.close();
    }
  };
}

function parseFeatures(answer) {
  const features = answer.split(/[,،;؛]/).map(item => item.trim()).filter(Boolean);
  if (features.length !== 3) {
    throw new Error('يجب إدخال ثلاث ميزات بالضبط، وافصل بينها بفواصل.');
  }
  return features;
}

function applyChangeRequest(spec, request) {
  const value = request.trim();
  const rules = [
    { labels: ['الوصف', 'description'], key: 'description' },
    { labels: ['المستخدم المستهدف', 'المستخدمون المستهدفون', 'target user', 'target users'], key: 'targetUser' },
    { labels: ['الميزات', 'الميزات الثلاث', 'features'], key: 'features' }
  ];

  for (const rule of rules) {
    for (const label of rule.labels) {
      const prefix = new RegExp('^' + escapeRegExp(label) + '\\s*[:：]\\s*', 'i');
      if (!prefix.test(value)) continue;
      const replacement = value.replace(prefix, '').trim();
      if (!replacement) throw new Error('طلب التعديل لا يحتوي على قيمة جديدة.');
      if (rule.key === 'features') {
        spec.features = parseFeatures(replacement);
      } else {
        spec[rule.key] = replacement;
      }
      spec.changeRequests.push(request.trim());
      return;
    }
  }

  spec.changeRequests.push(value);
}

function renderSpec(spec) {
  const tick = String.fromCharCode(96);
  const featureLines = spec.features.map((feature, index) => (index + 1) + '. ' + feature).join('\n');
  const skillLines = spec.skills.length
    ? spec.skills.map(skill => '- ' + tick + skill + tick).join('\n')
    : '- لا توجد Skills محددة';

  return [
    '# SPEC.md — Project Specification',
    '',
    '- **الحالة:** ' + spec.status,
    '- **المراجعة:** ' + spec.revision,
    '',
    '## 1. تعريف المشروع',
    '- **الاسم:** ' + (spec.name || 'غير محدد'),
    '- **نوع المشروع:** ' + (spec.projectType || 'غير محدد'),
    '',
    '## 2. وصف المشروع',
    spec.description,
    '',
    '## 3. المستخدم المستهدف',
    spec.targetUser,
    '',
    '## 4. أهم ثلاث ميزات',
    featureLines,
    '',
    '## 5. إعدادات المشروع من VIBE.md',
    '- **Template المختار:** ' + tick + (spec.template || 'غير محدد') + tick,
    '- **Skills المختارة:**',
    skillLines,
    '- **نسخة Vendor:** ' + (spec.vendorVersion || 'غير محددة'),
    '',
    ...(spec.changeRequests.length
      ? ['## 6. طلبات التعديل المسجلة', ...spec.changeRequests.map((item, index) => (index + 1) + '. ' + item), '']
      : []),
    '---',
    'Revision ' + spec.revision + ' — ' + spec.status,
    ''
  ].join('\n');
}

async function writeAtomic(filePath, content) {
  const temporaryPath = filePath + '.' + process.pid + '.tmp';
  try {
    await fs.writeFile(temporaryPath, content, { encoding: 'utf8', flag: 'wx' });
    await fs.rename(temporaryPath, filePath);
  } catch (error) {
    await fs.rm(temporaryPath, { force: true }).catch(() => {});
    throw error;
  }
}

function updateManifestAfterApproval(manifest, checksum, approvedAt) {
  const stagePattern = /^(\s*-\s*\*\*المرحلة الحالية:\*\*\s*)DEFINE\s*$/m;
  if (!stagePattern.test(manifest)) {
    throw new Error('تعذر تحديث المرحلة: لم يتم العثور على DEFINE في VIBE.md.');
  }
  let updated = manifest.replace(stagePattern, '$1PLAN');
  const gateLine = '- **Gate DEFINE:** OPEN - تمت الموافقة على Spec (SHA-256: ' + checksum + ')';
  const gatePattern = /^\s*-\s*\*\*Gate DEFINE:\*\*.*$/m;
  if (gatePattern.test(updated)) updated = updated.replace(gatePattern, gateLine);
  else updated = updated.trimEnd() + '\n' + gateLine + '\n';
  const approvalLine = '- **اعتماد Spec:** ' + approvedAt;
  const approvalPattern = /^\s*-\s*\*\*اعتماد Spec:\*\*.*$/m;
  if (approvalPattern.test(updated)) updated = updated.replace(approvalPattern, approvalLine);
  else updated = updated.trimEnd() + '\n' + approvalLine + '\n';
  return updated;
}

async function runStart({
  argv = process.argv.slice(2),
  cwd = process.cwd(),
  input = stdin,
  output = stdout
} = {}) {
  if (argv[0] !== 'start') {
    if (argv[0] === 'init') {
      return runInit({ argv, cwd, input, output });
    }
    throw new Error('الاستخدام: npx vibe-orchestra start');
  }

  const manifestPath = path.join(cwd, 'VIBE.md');
  let manifest;
  try {
    manifest = await fs.readFile(manifestPath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      output.write('لا يوجد مشروع Vibe هنا. شغّل npx vibe-orchestra init أولاً.\n');
      return { status: 'missing-manifest' };
    }
    throw error;
  }

  const stage = parseStage(manifest);
  if (!stage) {
    output.write('تعذر تحديد المرحلة الحالية من VIBE.md. لم يتم تنفيذ أي إجراء.\n');
    return { status: 'invalid-manifest' };
  }

  if (stage !== 'DEFINE') {
    output.write('أنت الآن في مرحلة ' + stage + '. مرحلة DEFINE مغلقة. تنفيذ المراحل التالية سيأتي في خطوة لاحقة.\n');
    if (stage === 'BUILD' && !/^\s*-\s*\*\*Gate DEFINE:\*\*\s*OPEN\b/m.test(manifest)) {
      output.write('رفض: لا يمكن بدء BUILD قبل الموافقة الصريحة على Spec وفتح Gate DEFINE.\n');
    }
    return { status: 'blocked', stage };
  }

  const spec = {
    name: extractField(manifest, 'اسم المشروع'),
    projectType: extractField(manifest, 'نوع المشروع'),
    template: extractField(manifest, 'Template المختار'),
    skills: extractSkills(manifest),
    vendorVersion: extractField(manifest, 'نسخة Vendor'),
    description: '',
    targetUser: '',
    features: [],
    status: 'DRAFT — بانتظار موافقة المستخدم',
    revision: 1,
    changeRequests: []
  };

  const session = await createPromptSession(input, output);
  try {
    spec.description = (await session.ask('ماذا تريد أن تبني؟ صف مشروعك في جملة واحدة.')).trim();
    spec.targetUser = (await session.ask('من هو المستخدم المستهدف؟')).trim();
    spec.features = parseFeatures(await session.ask('ما هي أهم 3 ميزات؟'));

    if (!spec.description || !spec.targetUser) {
      throw new Error('الوصف والمستخدم المستهدف حقول إلزامية.');
    }

    const specPath = path.join(cwd, 'SPEC.md');

    while (true) {
      const rendered = renderSpec(spec);
      await writeAtomic(specPath, rendered);
      output.write('\n----- SPEC.md -----\n' + rendered + '----- END SPEC.md -----\n');
      const decision = await session.ask('هل توافق على Spec؟ اكتب نعم / لا', true);
      if (decision === null) {
        output.write('لم تتم الموافقة على Spec. بقي المشروع في DEFINE ولم يُفتح Gate.\n');
        return { status: 'approval-pending', revision: spec.revision };
      }

      const normalized = decision.trim().toLowerCase();
      if (['نعم', 'yes', 'y'].includes(normalized)) {
        spec.status = 'APPROVED';
        const approvedSpec = renderSpec(spec);
        await writeAtomic(specPath, approvedSpec);
        const checksum = crypto.createHash('sha256').update(approvedSpec, 'utf8').digest('hex');
        const updatedManifest = updateManifestAfterApproval(
          manifest,
          checksum,
          new Date().toISOString()
        );
        await writeAtomic(manifestPath, updatedManifest);
        output.write('تمت الموافقة على Spec. المرحلة التالية: PLAN.\n');
        return { status: 'approved', revision: spec.revision, checksum };
      }

      if (['لا', 'no', 'n'].includes(normalized)) {
        const changeRequest = await session.ask('ماذا تريد أن تغيّر؟');
        if (!changeRequest.trim()) throw new Error('طلب التعديل لا يمكن أن يكون فارغاً.');
        applyChangeRequest(spec, changeRequest);
        spec.revision += 1;
        spec.status = 'DRAFT — بانتظار موافقة المستخدم';
        continue;
      }

      output.write('إجابة غير صالحة. اكتب نعم أو لا.\n');
    }
  } finally {
    session.close();
  }
}

if (require.main === module) {
  runStart().catch(error => {
    console.error('\nخطأ: ' + error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  extractField,
  parseStage,
  extractSkills,
  parseFeatures,
  applyChangeRequest,
  renderSpec,
  updateManifestAfterApproval,
  runStart
};
, 'g'), '');
    if (value && value !== 'لا توجد Skills محددة') skills.push(value);
  }
  return skills;
}

async function createPromptSession(input, output) {
  let readline = null;
  let answers = null;
  let index = 0;

  if (!input.isTTY) {
    if (typeof input[Symbol.asyncIterator] !== 'function') {
      throw new Error('تعذر قراءة مدخلات CLI غير التفاعلية.');
    }
    let raw = '';
    for await (const chunk of input) raw += chunk.toString();
    answers = raw.split(/\r?\n/);
    if (answers.at(-1) === '') answers.pop();
  } else {
    readline = createInterface({ input, output });
  }

  return {
    async ask(prompt, allowEof = false) {
      if (readline) {
        try {
          return await readline.question(prompt);
        } catch (error) {
          if (allowEof && (error.code === 'ERR_USE_AFTER_CLOSE' || /closed/i.test(error.message))) return null;
          throw error;
        }
      }
      output.write(prompt + '\n');
      if (index >= answers.length) {
        if (allowEof) return null;
        throw new Error('انتهت المدخلات قبل اكتمال أسئلة DEFINE.');
      }
      return answers[index++];
    },
    close() {
      readline?.close();
    }
  };
}

function parseFeatures(answer) {
  const features = answer.split(/[,،;؛]/).map(item => item.trim()).filter(Boolean);
  if (features.length !== 3) {
    throw new Error('يجب إدخال ثلاث ميزات بالضبط، وافصل بينها بفواصل.');
  }
  return features;
}

function applyChangeRequest(spec, request) {
  const value = request.trim();
  const rules = [
    { labels: ['الوصف', 'description'], key: 'description' },
    { labels: ['المستخدم المستهدف', 'المستخدمون المستهدفون', 'target user', 'target users'], key: 'targetUser' },
    { labels: ['الميزات', 'الميزات الثلاث', 'features'], key: 'features' }
  ];

  for (const rule of rules) {
    for (const label of rule.labels) {
      const prefix = new RegExp('^' + escapeRegExp(label) + '\\s*[:：]\\s*', 'i');
      if (!prefix.test(value)) continue;
      const replacement = value.replace(prefix, '').trim();
      if (!replacement) throw new Error('طلب التعديل لا يحتوي على قيمة جديدة.');
      if (rule.key === 'features') {
        spec.features = parseFeatures(replacement);
      } else {
        spec[rule.key] = replacement;
      }
      spec.changeRequests.push(request.trim());
      return;
    }
  }

  spec.changeRequests.push(value);
}

function renderSpec(spec) {
  const tick = String.fromCharCode(96);
  const featureLines = spec.features.map((feature, index) => (index + 1) + '. ' + feature).join('\n');
  const skillLines = spec.skills.length
    ? spec.skills.map(skill => '- ' + tick + skill + tick).join('\n')
    : '- لا توجد Skills محددة';

  return [
    '# SPEC.md — Project Specification',
    '',
    '- **الحالة:** ' + spec.status,
    '- **المراجعة:** ' + spec.revision,
    '',
    '## 1. تعريف المشروع',
    '- **الاسم:** ' + (spec.name || 'غير محدد'),
    '- **نوع المشروع:** ' + (spec.projectType || 'غير محدد'),
    '',
    '## 2. وصف المشروع',
    spec.description,
    '',
    '## 3. المستخدم المستهدف',
    spec.targetUser,
    '',
    '## 4. أهم ثلاث ميزات',
    featureLines,
    '',
    '## 5. إعدادات المشروع من VIBE.md',
    '- **Template المختار:** ' + tick + (spec.template || 'غير محدد') + tick,
    '- **Skills المختارة:**',
    skillLines,
    '- **نسخة Vendor:** ' + (spec.vendorVersion || 'غير محددة'),
    '',
    ...(spec.changeRequests.length
      ? ['## 6. طلبات التعديل المسجلة', ...spec.changeRequests.map((item, index) => (index + 1) + '. ' + item), '']
      : []),
    '---',
    'Revision ' + spec.revision + ' — ' + spec.status,
    ''
  ].join('\n');
}

async function writeAtomic(filePath, content) {
  const temporaryPath = filePath + '.' + process.pid + '.tmp';
  try {
    await fs.writeFile(temporaryPath, content, { encoding: 'utf8', flag: 'wx' });
    await fs.rename(temporaryPath, filePath);
  } catch (error) {
    await fs.rm(temporaryPath, { force: true }).catch(() => {});
    throw error;
  }
}

function updateManifestAfterApproval(manifest, checksum, approvedAt) {
  const stagePattern = /^(\s*-\s*\*\*المرحلة الحالية:\*\*\s*)DEFINE\s*$/m;
  if (!stagePattern.test(manifest)) {
    throw new Error('تعذر تحديث المرحلة: لم يتم العثور على DEFINE في VIBE.md.');
  }
  let updated = manifest.replace(stagePattern, '$1PLAN');
  const gateLine = '- **Gate DEFINE:** OPEN - تمت الموافقة على Spec (SHA-256: ' + checksum + ')';
  const gatePattern = /^\s*-\s*\*\*Gate DEFINE:\*\*.*$/m;
  if (gatePattern.test(updated)) updated = updated.replace(gatePattern, gateLine);
  else updated = updated.trimEnd() + '\n' + gateLine + '\n';
  const approvalLine = '- **اعتماد Spec:** ' + approvedAt;
  const approvalPattern = /^\s*-\s*\*\*اعتماد Spec:\*\*.*$/m;
  if (approvalPattern.test(updated)) updated = updated.replace(approvalPattern, approvalLine);
  else updated = updated.trimEnd() + '\n' + approvalLine + '\n';
  return updated;
}

async function runStart({
  argv = process.argv.slice(2),
  cwd = process.cwd(),
  input = stdin,
  output = stdout
} = {}) {
  if (argv[0] !== 'start') {
    if (argv[0] === 'init') {
      return runInit({ argv, cwd, input, output });
    }
    throw new Error('الاستخدام: npx vibe-orchestra start');
  }

  const manifestPath = path.join(cwd, 'VIBE.md');
  let manifest;
  try {
    manifest = await fs.readFile(manifestPath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      output.write('لا يوجد مشروع Vibe هنا. شغّل npx vibe-orchestra init أولاً.\n');
      return { status: 'missing-manifest' };
    }
    throw error;
  }

  const stage = parseStage(manifest);
  if (!stage) {
    output.write('تعذر تحديد المرحلة الحالية من VIBE.md. لم يتم تنفيذ أي إجراء.\n');
    return { status: 'invalid-manifest' };
  }

  if (stage !== 'DEFINE') {
    output.write('أنت الآن في مرحلة ' + stage + '. مرحلة DEFINE مغلقة. تنفيذ المراحل التالية سيأتي في خطوة لاحقة.\n');
    if (stage === 'BUILD' && !/^\s*-\s*\*\*Gate DEFINE:\*\*\s*OPEN\b/m.test(manifest)) {
      output.write('رفض: لا يمكن بدء BUILD قبل الموافقة الصريحة على Spec وفتح Gate DEFINE.\n');
    }
    return { status: 'blocked', stage };
  }

  const spec = {
    name: extractField(manifest, 'اسم المشروع'),
    projectType: extractField(manifest, 'نوع المشروع'),
    template: extractField(manifest, 'Template المختار'),
    skills: extractSkills(manifest),
    vendorVersion: extractField(manifest, 'نسخة Vendor'),
    description: '',
    targetUser: '',
    features: [],
    status: 'DRAFT — بانتظار موافقة المستخدم',
    revision: 1,
    changeRequests: []
  };

  const session = await createPromptSession(input, output);
  try {
    spec.description = (await session.ask('ماذا تريد أن تبني؟ صف مشروعك في جملة واحدة.')).trim();
    spec.targetUser = (await session.ask('من هو المستخدم المستهدف؟')).trim();
    spec.features = parseFeatures(await session.ask('ما هي أهم 3 ميزات؟'));

    if (!spec.description || !spec.targetUser) {
      throw new Error('الوصف والمستخدم المستهدف حقول إلزامية.');
    }

    const specPath = path.join(cwd, 'SPEC.md');

    while (true) {
      const rendered = renderSpec(spec);
      await writeAtomic(specPath, rendered);
      output.write('\n----- SPEC.md -----\n' + rendered + '----- END SPEC.md -----\n');
      const decision = await session.ask('هل توافق على Spec؟ اكتب نعم / لا', true);
      if (decision === null) {
        output.write('لم تتم الموافقة على Spec. بقي المشروع في DEFINE ولم يُفتح Gate.\n');
        return { status: 'approval-pending', revision: spec.revision };
      }

      const normalized = decision.trim().toLowerCase();
      if (['نعم', 'yes', 'y'].includes(normalized)) {
        spec.status = 'APPROVED';
        const approvedSpec = renderSpec(spec);
        await writeAtomic(specPath, approvedSpec);
        const checksum = crypto.createHash('sha256').update(approvedSpec, 'utf8').digest('hex');
        const updatedManifest = updateManifestAfterApproval(
          manifest,
          checksum,
          new Date().toISOString()
        );
        await writeAtomic(manifestPath, updatedManifest);
        output.write('تمت الموافقة على Spec. المرحلة التالية: PLAN.\n');
        return { status: 'approved', revision: spec.revision, checksum };
      }

      if (['لا', 'no', 'n'].includes(normalized)) {
        const changeRequest = await session.ask('ماذا تريد أن تغيّر؟');
        if (!changeRequest.trim()) throw new Error('طلب التعديل لا يمكن أن يكون فارغاً.');
        applyChangeRequest(spec, changeRequest);
        spec.revision += 1;
        spec.status = 'DRAFT — بانتظار موافقة المستخدم';
        continue;
      }

      output.write('إجابة غير صالحة. اكتب نعم أو لا.\n');
    }
  } finally {
    session.close();
  }
}

if (require.main === module) {
  runStart().catch(error => {
    console.error('\nخطأ: ' + error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  extractField,
  parseStage,
  extractSkills,
  parseFeatures,
  applyChangeRequest,
  renderSpec,
  updateManifestAfterApproval,
  runStart
};
