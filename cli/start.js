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

function parseSpecForPlan(specText) {
  const nameMatch = specText.match(/^\s*-\s*\*\*(?:الاسم|اسم المشروع):\*\*\s*(.*?)\s*$/m);
  const heading = specText.match(/^##\s*\d*[.)]?\s*أهم ثلاث ميزات\s*$/m) ||
    specText.match(/^##\s*أهم ثلاث ميزات\s*$/m);
  if (!nameMatch || !heading) throw new Error('تعذر استخراج اسم المشروع أو الميزات الثلاث من SPEC.md.');
  const start = specText.indexOf(heading[0]) + heading[0].length;
  const remainder = specText.slice(start);
  const nextHeading = remainder.search(/^##\s+/m);
  const section = nextHeading < 0 ? remainder : remainder.slice(0, nextHeading);
  const features = [...section.matchAll(/^\s*\d+[.)]\s+(.+?)\s*$/gm)].map(match => match[1].trim());
  if (features.length !== 3 || features.some(feature => !feature)) {
    throw new Error('يجب أن يحتوي SPEC.md على ثلاث ميزات مرقمة بالضبط قبل بدء PLAN.');
  }
  const status = specText.match(/^\s*-\s*\*\*الحالة:\*\*\s*(.*?)\s*$/m);
  if (status && !/^APPROVED\b/i.test(status[1])) throw new Error('يجب اعتماد SPEC.md في DEFINE قبل إنشاء PLAN.');
  return { projectName: nameMatch[1].trim(), features };
}

function buildPlanTasks(features) {
  const tasks = [];
  features.forEach((feature, index) => {
    const n = String(index + 1).padStart(2, '0');
    const base = 'src/features/feature-' + n;
    const group = index + 1;
    tasks.push({ phase: 1, feature, title: 'تعريف أنواع البيانات والعقود الأساسية لميزة "' + feature + '"',
      files: [base + '/feature-' + n + '.types.ts', base + '/feature-' + n + '.types.test.ts'], dependsOn: [] });
    tasks.push({ phase: 2, feature, title: 'إنشاء واجهة المستخدم ومكونات التفاعل لميزة "' + feature + '"',
      files: [base + '/feature-' + n + '.page.tsx', base + '/components/feature-' + n + '.form.tsx', base + '/components/feature-' + n + '.list.tsx'], dependsOn: [group] });
    tasks.push({ phase: 3, feature, title: 'إنشاء خدمة وواجهة API والتحقق من مدخلات ميزة "' + feature + '"',
      files: [base + '/feature-' + n + '.service.ts', 'src/app/api/feature-' + n + '/route.ts', base + '/feature-' + n + '.service.test.ts'], dependsOn: [group, group + 3] });
  });
  return [...tasks.filter(task => task.phase === 1), ...tasks.filter(task => task.phase === 2), ...tasks.filter(task => task.phase === 3)];
}

function renderPlan(plan) {
  const lines = ['# PLAN.md — Implementation Plan', '',
    '- **اسم المشروع:** ' + plan.projectName,
    '- **المراجعة:** ' + plan.revision,
    '- **الحالة:** ' + plan.status, '',
    '## ترتيب التنفيذ والمهام', '',
    'ترتيب التنفيذ: العقود والأنواع الأساسية أولاً، ثم واجهات المستخدم، ثم الخدمات وواجهات API.',
    'كل مهمة تذكر الملفات المتوقع إنشاؤها والمهام التي تعتمد عليها.', ''];
  plan.tasks.forEach((task, index) => {
    const number = index + 1;
    const dependencies = task.dependsOn.length
      ? task.dependsOn.map(dep => 'المهمة رقم ' + dep).join('، ')
      : 'لا توجد؛ مهمة مستقلة ويمكن البدء بها أولاً';
    lines.push(number + '. **' + task.title + '**',
      '   - الميزة: ' + task.feature,
      '   - الملفات التي ستُنشأ:',
      ...task.files.map(file => '     - ' + String.fromCharCode(96) + file + String.fromCharCode(96)),
      '   - الاعتماديات: ' + dependencies, '');
  });
  if (plan.changeRequests.length) {
    lines.push('## تعديلات المستخدم على الخطة', '');
    plan.changeRequests.forEach((request, index) => lines.push((index + 1) + '. ' + request));
    lines.push('');
  }
  lines.push('## حالة الموافقة', plan.status === 'APPROVED'
    ? 'تمت الموافقة على هذه الخطة من المستخدم.' : 'بانتظار موافقة المستخدم على هذه الخطة.', '');
  return lines.join('\n');
}

function updateManifestAfterPlanApproval(manifest, checksum, approvedAt) {
  const stagePattern = /^(\s*-\s*\*\*المرحلة الحالية:\*\*\s*)PLAN\s*$/m;
  if (!stagePattern.test(manifest)) throw new Error('تعذر تحديث المرحلة: لم يتم العثور على PLAN في VIBE.md.');
  let updated = manifest.replace(stagePattern, '$1BUILD');
  const gateLine = '- **Gate PLAN:** OPEN - تمت الموافقة على الخطة (SHA-256: ' + checksum + ')';
  const gatePattern = /^\s*-\s*\*\*Gate PLAN:\*\*.*$/m;
  if (gatePattern.test(updated)) updated = updated.replace(gatePattern, gateLine);
  else updated = updated.trimEnd() + '\n' + gateLine + '\n';
  const approvalLine = '- **اعتماد PLAN:** ' + approvedAt;
  const approvalPattern = /^\s*-\s*\*\*اعتماد PLAN:\*\*.*$/m;
  if (approvalPattern.test(updated)) updated = updated.replace(approvalPattern, approvalLine);
  else updated = updated.trimEnd() + '\n' + approvalLine + '\n';
  return updated;
}

async function runPlan({ cwd, manifest, input, output }) {
  let specText;
  try { specText = await fs.readFile(path.join(cwd, 'SPEC.md'), 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') {
      output.write('لا يوجد SPEC.md. شغّل DEFINE أولاً.\n');
      return { status: 'missing-spec' };
    }
    throw error;
  }
  if (!/^\s*-\s*\*\*Gate DEFINE:\*\*\s*OPEN\b/m.test(manifest)) {
    output.write('رفض: يجب فتح Gate DEFINE بالموافقة على Spec قبل إنشاء PLAN.\n');
    return { status: 'define-gate-closed' };
  }
  const parsed = parseSpecForPlan(specText);
  const plan = { projectName: parsed.projectName, tasks: buildPlanTasks(parsed.features),
    revision: 1, status: 'DRAFT — بانتظار موافقة المستخدم', changeRequests: [] };
  const planPath = path.join(cwd, 'PLAN.md');
  const session = await createPromptSession(input, output);
  try {
    while (true) {
      const rendered = renderPlan(plan);
      await writeAtomic(planPath, rendered);
      output.write('\n----- PLAN.md -----\n' + rendered + '----- END PLAN.md -----\n');
      const decision = await session.ask('هل توافق على الخطة؟ اكتب نعم / لا', true);
      if (decision === null) {
        output.write('لم تتم الموافقة على الخطة. بقي المشروع في PLAN ولم يُفتح Gate PLAN.\n');
        return { status: 'approval-pending', revision: plan.revision };
      }
      const normalized = decision.trim().toLowerCase();
      if (['نعم', 'yes', 'y'].includes(normalized)) {
        plan.status = 'APPROVED';
        const approvedPlan = renderPlan(plan);
        await writeAtomic(planPath, approvedPlan);
        const checksum = crypto.createHash('sha256').update(approvedPlan, 'utf8').digest('hex');
        const updated = updateManifestAfterPlanApproval(manifest, checksum, new Date().toISOString());
        await writeAtomic(path.join(cwd, 'VIBE.md'), updated);
        output.write('تمت الموافقة على الخطة. المرحلة التالية: BUILD.\n');
        return { status: 'approved', revision: plan.revision, checksum };
      }
      if (['لا', 'no', 'n'].includes(normalized)) {
        const change = await session.ask('ماذا تريد أن تغيّر؟', true);
        if (change === null || !change.trim()) {
          output.write('لم يُسجل تعديل؛ بقي المشروع في PLAN ولم يُفتح Gate PLAN.\n');
          return { status: 'approval-pending', revision: plan.revision };
        }
        plan.changeRequests.push(change.trim());
        plan.revision += 1;
        plan.status = 'DRAFT — بانتظار موافقة المستخدم';
        continue;
      }
      output.write('إجابة غير صالحة. اكتب نعم أو لا.\n');
    }
  } finally { session.close(); }
}


function parsePlanForBuild(planText) {
  const projectMatch = planText.match(/^\s*-\s*\*\*اسم المشروع:\*\*\s*(.*?)\s*$/m);
  const taskMatches = [...planText.matchAll(/^(\d+)\.\s+\*\*(.+?)\*\*\s*$/gm)];
  if (!projectMatch || taskMatches.length === 0) throw new Error('تعذر استخراج اسم المشروع أو المهام من PLAN.md.');
  const tasks = taskMatches.map((match, index) => {
    const start = match.index + match[0].length;
    const end = index + 1 < taskMatches.length ? taskMatches[index + 1].index : planText.length;
    const section = planText.slice(start, end);
    const featureMatch = section.match(/^\s*-\s*الميزة:\s*(.*?)\s*$/m);
    const dependencyMatch = section.match(/^\s*-\s*الاعتماديات:\s*(.*?)\s*$/m);
    const filesSection = section.match(/^\s*-\s*الملفات التي ستُنشأ:\s*\r?\n([\s\S]*?)(?=^\s*-\s*الاعتماديات:)/m);
    const files = filesSection ? [...filesSection[1].matchAll(/^\s*-\s*\x60([^\x60]+)\x60\s*$/gm)].map(item => item[1].trim()) : [];
    if (Number(match[1]) !== index + 1 || !featureMatch || !dependencyMatch || files.length === 0) throw new Error('بنية المهمة رقم ' + match[1] + ' في PLAN.md غير مكتملة أو غير مرتبة.');
    const dependencyText = dependencyMatch[1].trim();
    const dependencies = dependencyText.includes('لا توجد') ? [] : [...dependencyText.matchAll(/المهمة رقم\s+(\d+)/g)].map(item => Number(item[1]));
    if (!dependencyText.includes('لا توجد') && dependencies.length === 0) throw new Error('تعذر قراءة اعتماديات المهمة رقم ' + match[1] + '.');
    return { id: Number(match[1]), title: match[2].trim(), feature: featureMatch[1].trim(), files, dependencies };
  });
  const ids = new Set(tasks.map(task => task.id));
  for (const task of tasks) for (const dependency of task.dependencies) {
    if (!ids.has(dependency)) throw new Error('المهمة رقم ' + task.id + ' تعتمد على مهمة غير موجودة: ' + dependency + '.');
    if (dependency >= task.id) throw new Error('ترتيب الاعتماديات غير صالح: يجب تنفيذ المهمة ' + dependency + ' قبل المهمة ' + task.id + '.');
  }
  return { projectName: projectMatch[1].trim(), tasks };
}

function safeBuildPath(cwd, relativePath) {
  if (!relativePath || path.isAbsolute(relativePath) || /^[A-Za-z]:/.test(relativePath) || relativePath.includes('\\')) throw new Error('مسار ملف غير آمن في PLAN.md: ' + relativePath);
  if (relativePath.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('مسار ملف غير آمن في PLAN.md: ' + relativePath);
  const absolute = path.resolve(cwd, relativePath);
  const relative = path.relative(cwd, absolute);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('مسار ملف خارج مجلد المشروع: ' + relativePath);
  return absolute;
}

function buildIdentifier(value) {
  const words = String(value).normalize('NFKD').replace(/[^A-Za-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  return words.map(word => word.charAt(0).toUpperCase() + word.slice(1)).join('') || 'Feature';
}

function renderBuildFile(relativePath, feature, taskId) {
  const base = path.posix.basename(relativePath);
  const featureId = 'Feature' + String(taskId).padStart(2, '0');
  if (base.endsWith('.types.ts')) return '// TODO: define types for ' + feature + '\nexport type ' + featureId + 'Types = {};\n';
  if (base.endsWith('.types.test.ts')) return '// TODO: test types.\n';
  if (base.endsWith('.service.test.ts')) return '// TODO: test service.\n';
  if (base.endsWith('.tsx')) return '// TODO: implement UI for ' + feature + '\nexport function ' + buildIdentifier(base.replace(/\.tsx$/, '')) + '() {\n  return <div>TODO</div>;\n}\n';
  if (base.endsWith('.service.ts')) return '// TODO: implement API for ' + feature + '\nexport function execute' + featureId + '(): Promise<void> {\n  return Promise.resolve();\n}\n';
  if (relativePath.includes('/api/') || base === 'route.ts') return '// TODO: implement API for ' + feature + '\nexport function GET(): Promise<Response> {\n  return Promise.resolve(new Response());\n}\n';
  return '// TODO: implement ' + feature + ' (task ' + taskId + ').\n';
}

function updateManifestAfterBuild(manifest, buildLogHash, builtAt) {
  const stagePattern = /^(\s*-\s*\*\*المرحلة الحالية:\*\*\s*)BUILD\s*$/m;
  if (!stagePattern.test(manifest)) throw new Error('تعذر تحديث المرحلة: لم يتم العثور على BUILD في VIBE.md.');
  let updated = manifest.replace(stagePattern, '$1VERIFY');
  const gateLine = '- **Gate BUILD:** OPEN - تم إنشاء ملفات الخطة (SHA-256: ' + buildLogHash + ')';
  const gatePattern = /^\s*-\s*\*\*Gate BUILD:\*\*.*$/m;
  if (gatePattern.test(updated)) updated = updated.replace(gatePattern, gateLine);
  else updated = updated.trimEnd() + '\n' + gateLine + '\n';
  const buildLine = '- **تاريخ BUILD:** ' + builtAt;
  const buildPattern = /^\s*-\s*\*\*تاريخ BUILD:\*\*.*$/m;
  if (buildPattern.test(updated)) updated = updated.replace(buildPattern, buildLine);
  else updated = updated.trimEnd() + '\n' + buildLine + '\n';
  return updated;
}

function renderBuildLog(projectName, taskCount, createdFiles, builtAt) {
  const tick = String.fromCharCode(96);
  return ['# BUILD_LOG.md — Build Structure Log', '',
    '- **اسم المشروع:** ' + projectName,
    '- **عدد المهام:** ' + taskCount,
    '- **تاريخ البناء:** ' + builtAt, '',
    '## الملفات التي أنشأها BUILD', '',
    ...(createdFiles.length ? createdFiles.map(file => '- ' + tick + file + tick) : ['- لم يتم إنشاء ملفات جديدة؛ كانت جميع ملفات الخطة موجودة مسبقاً.']),
    '', '---', 'تم إنشاء الهيكل الأولي فقط. لا يمثل ذلك تنفيذ منطق الميزات أو اكتمالها.', ''
  ].join('\n');
}

async function runBuild({ cwd, manifest, output }) {
  let planText;
  try { planText = await fs.readFile(path.join(cwd, 'PLAN.md'), 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') {
      output.write('لا يوجد PLAN.md. شغّل PLAN أولاً.\n');
      return { status: 'missing-plan' };
    }
    throw error;
  }
  if (!/^\s*-\s*\*\*Gate PLAN:\*\*\s*OPEN\b/m.test(manifest)) {
    output.write('رفض: لا يمكن بدء BUILD قبل الموافقة الصريحة على الخطة وفتح Gate PLAN.\n');
    return { status: 'plan-gate-closed' };
  }
  const expectedPlanHash = extractPlanHash(manifest);
  const actualPlanHash = sha256Text(planText);
  if (!expectedPlanHash || expectedPlanHash !== actualPlanHash) {
    const reason = expectedPlanHash ? 'SHA-256 غير مطابق للبصمة المعتمدة.' : 'بصمة SHA-256 المعتمدة مفقودة أو غير صالحة.';
    await writeAtomic(path.join(cwd, 'VIBE.md'), updateManifestAfterPlanIntegrityFailure(manifest, reason));
    output.write('رفض BUILD: سلامة PLAN.md غير مثبتة؛ تم إغلاق Gate PLAN ولم تُنشأ ملفات أو BUILD_LOG. ' + reason + '\n');
    return { status: 'plan-integrity-failed', expectedPlanHash, actualPlanHash };
  }
  const plan = parsePlanForBuild(planText);
  const completedTasks = new Set();
  const createdFiles = [];
  const allFiles = new Set();
  for (const task of plan.tasks) {
    for (const dependency of task.dependencies) if (!completedTasks.has(dependency)) {
      throw new Error('تم إيقاف BUILD: المهمة ' + task.id + ' تعتمد على المهمة ' + dependency + ' التي لم تكتمل بعد.');
    }
    for (const relativePath of task.files) {
      const absolutePath = safeBuildPath(cwd, relativePath);
      if (allFiles.has(relativePath)) throw new Error('PLAN.md يكرر مسار الملف: ' + relativePath);
      allFiles.add(relativePath);
      await fs.mkdir(path.dirname(absolutePath), { recursive: true });
      try {
        await fs.writeFile(absolutePath, renderBuildFile(relativePath, task.feature, task.id), { encoding: 'utf8', flag: 'wx' });
        createdFiles.push(relativePath);
      } catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    completedTasks.add(task.id);
  }
  const builtAt = new Date().toISOString();
  const buildLog = renderBuildLog(plan.projectName, plan.tasks.length, [...allFiles], builtAt);
  await writeAtomic(path.join(cwd, 'BUILD_LOG.md'), buildLog);
  const checksum = sha256Text(buildLog);
  await writeAtomic(path.join(cwd, 'VIBE.md'), updateManifestAfterBuild(manifest, checksum, builtAt));
  output.write('تم إنشاء هيكل المشروع. المرحلة التالية: VERIFY.\n');
  return { status: 'built', taskCount: plan.tasks.length, createdFiles, builtAt, checksum };
}


function parseBuildLog(buildLogText) {
  const projectMatch = buildLogText.match(/^\s*-\s*\*\*اسم المشروع:\*\*\s*(.*?)\s*$/m);
  const filesHeading = buildLogText.match(/^##\s*الملفات التي أنشأها BUILD\s*$/m);
  if (!projectMatch || !filesHeading) throw new Error('بنية BUILD_LOG.md غير مكتملة: اسم المشروع أو قائمة الملفات غير موجودة.');
  const start = buildLogText.indexOf(filesHeading[0]) + filesHeading[0].length;
  const section = buildLogText.slice(start).split(/^---\s*$/m)[0];
  const tick = String.fromCharCode(96);
  const files = section.split(/\r?\n/).map(line => {
    const trimmed = line.trim();
    return trimmed.startsWith('- ' + tick) && trimmed.endsWith(tick) ? trimmed.slice(3, -1).trim() : '';
  }).filter(Boolean);
  const duplicateFiles = files.filter((file, index) => files.indexOf(file) !== index);
  return { projectName: projectMatch[1].trim(), files, duplicateFiles };
}

function extractBuildLogHash(manifest) {
  const match = manifest.match(/^\s*-\s*\*\*Gate BUILD:\*\*.*?SHA-256:\s*([a-f0-9]{64})\s*\)/mi);
  return match ? match[1].toLowerCase() : '';
}

function extractPlanHash(manifest) {
  const match = manifest.match(/^\s*-\s*\*\*Gate PLAN:\*\*.*?SHA-256:\s*([a-f0-9]{64})\s*\)/mi);
  return match ? match[1].toLowerCase() : '';
}

function sha256Text(content) {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

function updateManifestAfterPlanIntegrityFailure(manifest, reason) {
  const approvedHash = extractPlanHash(manifest);
  const hashSuffix = approvedHash ? ' (SHA-256: ' + approvedHash + ')' : '';
  const gateLine = '- **Gate PLAN:** CLOSED - فشل التحقق من سلامة PLAN.md: ' + reason + hashSuffix;
  const gatePattern = /^\s*-\s*\*\*Gate PLAN:\*\*.*$/m;
  if (gatePattern.test(manifest)) return manifest.replace(gatePattern, gateLine);
  return manifest.trimEnd() + '\n' + gateLine + '\n';
}

function safeVerifyPath(cwd, relativePath) {
  if (!relativePath || path.isAbsolute(relativePath) || /^[A-Za-z]:/.test(relativePath) || relativePath.includes('\\')) {
    throw new Error('مسار ملف غير آمن في BUILD_LOG.md: ' + relativePath);
  }
  if (relativePath.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('مسار ملف غير آمن في BUILD_LOG.md: ' + relativePath);
  }
  const absolute = path.resolve(cwd, relativePath);
  const relative = path.relative(path.resolve(cwd), absolute);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('مسار ملف خارج مجلد المشروع: ' + relativePath);
  }
  return absolute;
}

async function resolveSafeVerifyPath(cwd, relativePath) {
  const absolutePath = safeVerifyPath(cwd, relativePath);
  const projectRoot = await fs.realpath(cwd);
  const resolvedPath = await fs.realpath(absolutePath);
  const relativeRealPath = path.relative(projectRoot, resolvedPath);
  if (!relativeRealPath || relativeRealPath === '..' || relativeRealPath.startsWith('..' + path.sep) || path.isAbsolute(relativeRealPath)) {
    const error = new Error('تم رفض المسار الرمزي لأنه يشير خارج مجلد المشروع: ' + relativePath);
    error.code = 'EOUTSIDE';
    throw error;
  }
  return resolvedPath;
}

function inspectVerifyFile(content) {
  const openBraces = (content.match(/\{/g) || []).length;
  const closeBraces = (content.match(/\}/g) || []).length;
  const openParens = (content.match(/\(/g) || []).length;
  const closeParens = (content.match(/\)/g) || []).length;
  const errors = [];
  if (openBraces !== closeBraces) errors.push('عدم تطابق الأقواس المعقوفة: {=' + openBraces + ' و }=' + closeBraces);
  if (openParens !== closeParens) errors.push('عدم تطابق الأقواس الدائرية: (=' + openParens + ' و )=' + closeParens);
  return { errors, todoCount: (content.match(/TODO/g) || []).length };
}

function renderVerifyReport(report) {
  const lines = [
    '# VERIFY_REPORT.md — Build Verification Report', '',
    '- **اسم المشروع:** ' + report.projectName,
    '- **تاريخ التحقق:** ' + report.verifiedAt,
    '- **عدد الملفات المتوقعة في PLAN:** ' + report.expectedFiles.length,
    '- **عدد المسارات المسجلة في BUILD_LOG:** ' + report.buildLogFiles.length,
    '- **عدد الملفات المتحقق منها:** ' + report.totalFiles,
    '- **الملفات الموجودة:** ' + report.existingFiles.length,
    '- **الملفات المفقودة:** ' + report.missingFiles.length,
    '- **الملفات الفارغة:** ' + report.emptyFiles.length,
    '- **المسارات غير الآمنة أو غير القابلة للحل:** ' + report.unsafePaths.length,
    '- **أخطاء Structural Delimiter Check:** ' + report.delimiterErrors.length,
    '- **عدد TODO المتبقية:** ' + report.todoCount,
    '- **حالة Gate PLAN:** ' + (report.planGateOpen ? 'OPEN' : 'CLOSED'),
    '- **تطابق SHA-256 لـ PLAN:** ' + (report.planHashValid === null ? 'لم يُفحص' : (report.planHashValid ? 'نعم' : 'لا')),
    '- **SHA-256 الحالي لـ PLAN:** ' + (report.actualPlanHash || 'غير متاح'),
    '- **SHA-256 المعتمد لـ PLAN:** ' + (report.expectedPlanHash || 'غير موجود/غير صالح'),
    '- **تطابق SHA-256 لـ BUILD_LOG:** ' + (report.buildLogHashValid ? 'نعم' : 'لا'), '',
    '## اختلاف PLAN.md و BUILD_LOG.md', '',
    ...(report.planFilesMissingFromBuildLog.length ? report.planFilesMissingFromBuildLog.map(file => '- مفقود من BUILD_LOG: ' + file) : ['- لا توجد ملفات متوقعة مفقودة من BUILD_LOG.']),
    ...(report.buildLogFilesNotInPlan.length ? report.buildLogFilesNotInPlan.map(file => '- غير موجود في PLAN: ' + file) : ['- لا توجد ملفات إضافية في BUILD_LOG.']),
    ...(report.duplicatePlanFiles.length ? report.duplicatePlanFiles.map(file => '- مسار مكرر في PLAN: ' + file) : ['- لا توجد مسارات مكررة في PLAN.']),
    ...(report.duplicateBuildLogFiles.length ? report.duplicateBuildLogFiles.map(file => '- مسار مكرر في BUILD_LOG: ' + file) : ['- لا توجد مسارات مكررة في BUILD_LOG.']),
    ...(report.projectNameMismatch ? ['- اسم المشروع في BUILD_LOG لا يطابق PLAN.'] : []),
    ...(report.planHashValid ? [] : ['- PLAN.md عُدّل بعد الموافقة أو أن SHA-256 المعتمد في Gate PLAN مفقود/غير صالح.']),
    ...(report.buildLogHashValid ? [] : ['- BUILD_LOG.md عُدّل بعد BUILD أو أن SHA-256 المسجل مفقود/غير صالح.']), '',
    '## الملفات المفقودة', '',
    ...(report.missingFiles.length ? report.missingFiles.map(file => '- ' + file) : ['- لا توجد ملفات مفقودة.']), '',
    '## الملفات الفارغة', '',
    ...(report.emptyFiles.length ? report.emptyFiles.map(file => '- ' + file) : ['- لا توجد ملفات فارغة.']), '',
    '## المسارات غير الآمنة أو غير القابلة للحل', '',
    ...(report.unsafePaths.length ? report.unsafePaths.map(item => '- ' + item.file + ': ' + item.reason) : ['- لا توجد مسارات غير آمنة.']), '',
    '## Structural Delimiter Check', '',
    'هذا فحص بنيوي بسيط لعدد المحددات { } و ( ). ليس JavaScript/TypeScript Syntax Validation ولا يحلل القواعد أو AST أو النصوص المقتبسة والتعليقات.',
    ...(report.delimiterErrors.length ? report.delimiterErrors.flatMap(item => ['- ' + item.file, ...item.errors.map(error => '  - ' + error)]) : ['- لا توجد أخطاء في توازن المحددات.']),
    ...(report.preflightErrors?.length ? ['', '## أخطاء التحقق الأولية', '', ...report.preflightErrors.map(error => '- ' + error)] : []),
    '', '## النتيجة النهائية', '', '**' + report.result + '**', '',
    report.result === 'PASS'
      ? 'تم التحقق من تطابق قائمة الملفات بين PLAN وBUILD_LOG وسلامة SHA-256 ووجود الملفات وعدم وجود أخطاء في Structural Delimiter Check.'
      : 'يجب معالجة كل اختلاف أو مسار غير آمن أو ملف مفقود/فارغ أو خطأ محددات ثم إعادة تشغيل VERIFY.',
    ''
  ];
  return lines.join('\n');
}

function updateManifestAfterVerify(manifest, reportHash, verifiedAt, passed) {
  const stagePattern = /^(\s*-\s*\*\*المرحلة الحالية:\*\*\s*)VERIFY\s*$/m;
  if (!stagePattern.test(manifest)) throw new Error('تعذر تحديث المرحلة: لم يتم العثور على VERIFY في VIBE.md.');
  let updated = manifest;
  const gateLine = passed
    ? '- **Gate VERIFY:** OPEN - تم التحقق من البناء (SHA-256: ' + reportHash + ')'
    : '- **Gate VERIFY:** CLOSED - يجب إصلاح الملفات المذكورة في VERIFY_REPORT.md (SHA-256: ' + reportHash + ')';
  const gatePattern = /^\s*-\s*\*\*Gate VERIFY:\*\*.*$/m;
  if (gatePattern.test(updated)) updated = updated.replace(gatePattern, gateLine);
  else updated = updated.trimEnd() + '\n' + gateLine + '\n';
  const dateLine = '- **تاريخ VERIFY:** ' + verifiedAt;
  const datePattern = /^\s*-\s*\*\*تاريخ VERIFY:\*\*.*$/m;
  if (datePattern.test(updated)) updated = updated.replace(datePattern, dateLine);
  else updated = updated.trimEnd() + '\n' + dateLine + '\n';
  return updated;
}

async function runVerify({ cwd, manifest, output }) {
  const verifiedAt = new Date().toISOString();
  const emptyReport = (reason, planGateOpen = false) => ({
    projectName: 'غير محدد', verifiedAt, expectedFiles: [], buildLogFiles: [], totalFiles: 0,
    existingFiles: [], missingFiles: [], emptyFiles: [], unsafePaths: [], delimiterErrors: [],
    todoCount: 0, planFilesMissingFromBuildLog: [], buildLogFilesNotInPlan: [],
    duplicatePlanFiles: [], duplicateBuildLogFiles: [], projectNameMismatch: false,
    buildLogHashValid: false, planHashValid: null, planGateOpen, planIntegrityFailure: false, expectedPlanHash: '', actualPlanHash: '', preflightErrors: [reason], result: 'FAIL'
  });
  const persist = async (report) => {
    report.result = 'FAIL';
    const reportText = renderVerifyReport(report);
    await writeAtomic(path.join(cwd, 'VERIFY_REPORT.md'), reportText);
    const reportHash = crypto.createHash('sha256').update(reportText, 'utf8').digest('hex');
    let failedManifest = updateManifestAfterVerify(manifest, reportHash, verifiedAt, false);
    if (report.planIntegrityFailure) {
      const reason = report.preflightErrors?.[0] || 'SHA-256 الخاص بـ PLAN.md غير مطابق.';
      failedManifest = updateManifestAfterPlanIntegrityFailure(failedManifest, reason);
    }
    await writeAtomic(path.join(cwd, 'VIBE.md'), failedManifest);
    output.write('VERIFY FAIL. أصلح الملفات في VERIFY_REPORT.md ثم شغّل start مرة أخرى.\n');
    return { status: 'failed', report, reportHash };
  };

  const planGateOpen = /^\s*-\s*\*\*Gate PLAN:\*\*\s*OPEN\b/m.test(manifest);
  if (!planGateOpen) {
    const reason = 'Gate PLAN مغلقة؛ يلزم اعتماد PLAN جديد قبل استئناف VERIFY.';
    output.write('VERIFY FAIL: ' + reason + '\n');
    return persist({ ...emptyReport(reason), planGateOpen: false });
  }

  let planText;
  let buildLogText;
  try {
    [planText, buildLogText] = await Promise.all([
      fs.readFile(path.join(cwd, 'PLAN.md'), 'utf8'),
      fs.readFile(path.join(cwd, 'BUILD_LOG.md'), 'utf8')
    ]);
  } catch (error) {
    if (error.code === 'ENOENT') {
      output.write('لا يوجد PLAN أو BUILD_LOG. شغّل BUILD أولاً.\n');
      return persist(emptyReport('PLAN.md أو BUILD_LOG.md غير موجود.', planGateOpen));
    }
    throw error;
  }
  const expectedPlanHash = extractPlanHash(manifest);
  const actualPlanHash = sha256Text(planText);
  const planHashValid = Boolean(expectedPlanHash) && expectedPlanHash === actualPlanHash;
  if (!/^\s*-\s*\*\*Gate BUILD:\*\*\s*OPEN\b/m.test(manifest)) {
    output.write('رفض: لا يمكن بدء VERIFY قبل اكتمال BUILD وفتح Gate BUILD.\n');
    return persist({ ...emptyReport('Gate BUILD مغلق أو غير موجود.'), planGateOpen, planHashValid, expectedPlanHash, actualPlanHash });
  }
  if (!planHashValid) {
    const reason = expectedPlanHash ? 'PLAN.md عُدّل بعد الموافقة؛ SHA-256 الحالي لا يطابق Gate PLAN.' : 'بصمة SHA-256 المعتمدة للخطة مفقودة أو غير صالحة في Gate PLAN.';
    output.write('VERIFY FAIL: ' + reason + '\n');
    return persist({ ...emptyReport(reason), planGateOpen, planHashValid: false, planIntegrityFailure: true, expectedPlanHash, actualPlanHash });
  }

  let plan;
  let buildLog;
  try {
    plan = parsePlanForBuild(planText);
    buildLog = parseBuildLog(buildLogText);
  } catch (error) {
    return persist({ ...emptyReport(error.message), planGateOpen, planHashValid, expectedPlanHash, actualPlanHash });
  }

  const expectedFiles = plan.tasks.flatMap(task => task.files);
  const duplicatePlanFiles = expectedFiles.filter((file, index) => expectedFiles.indexOf(file) !== index);
  const duplicateBuildLogFiles = buildLog.duplicateFiles;
  const expectedSet = new Set(expectedFiles);
  const buildLogSet = new Set(buildLog.files);
  const planFilesMissingFromBuildLog = expectedFiles.filter(file => !buildLogSet.has(file));
  const buildLogFilesNotInPlan = buildLog.files.filter(file => !expectedSet.has(file));
  const planName = plan.projectName;
  const projectNameMismatch = buildLog.projectName !== planName;
  const expectedBuildLogHash = extractBuildLogHash(manifest);
  const actualBuildLogHash = sha256Text(buildLogText);
  const buildLogHashValid = Boolean(expectedBuildLogHash) && expectedBuildLogHash === actualBuildLogHash;

  const existingFiles = [];
  const missingFiles = [];
  const emptyFiles = [];
  const unsafePaths = [];
  const delimiterErrors = [];
  let todoCount = 0;

  for (const relativePath of expectedFiles) {
    let resolvedPath;
    try {
      resolvedPath = await resolveSafeVerifyPath(cwd, relativePath);
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
        missingFiles.push(relativePath);
        unsafePaths.push({ file: relativePath, reason: 'تعذر fs.realpath: الملف/الرابط مفقود أو الرابط الرمزي مكسور؛ لم تتم قراءة أي محتويات.' });
        continue;
      }
      if (error.code === 'EOUTSIDE') {
        unsafePaths.push({ file: relativePath, reason: error.message + '؛ لم تتم قراءة أي محتويات.' });
        continue;
      }
      unsafePaths.push({ file: relativePath, reason: 'تعذر التحقق الآمن من المسار (' + (error.code || error.message) + ')؛ لم تتم قراءة أي محتويات.' });
      continue;
    }
    let content;
    try {
      const stat = await fs.stat(resolvedPath);
      if (!stat.isFile()) {
        missingFiles.push(relativePath);
        continue;
      }
      content = await fs.readFile(resolvedPath, 'utf8');
      existingFiles.push(relativePath);
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
        missingFiles.push(relativePath);
        continue;
      }
      unsafePaths.push({ file: relativePath, reason: 'تعذر فحص الملف بأمان (' + (error.code || error.message) + ').' });
      continue;
    }
    if (Buffer.byteLength(content, 'utf8') === 0) {
      emptyFiles.push(relativePath);
      continue;
    }
    const inspection = inspectVerifyFile(content);
    todoCount += inspection.todoCount;
    if (inspection.errors.length) delimiterErrors.push({ file: relativePath, errors: inspection.errors });
  }

  const passed =
    planFilesMissingFromBuildLog.length === 0 &&
    buildLogFilesNotInPlan.length === 0 &&
    duplicatePlanFiles.length === 0 &&
    duplicateBuildLogFiles.length === 0 &&
    !projectNameMismatch &&
    buildLogHashValid &&
    planGateOpen &&
    planHashValid &&
    missingFiles.length === 0 &&
    emptyFiles.length === 0 &&
    unsafePaths.length === 0 &&
    delimiterErrors.length === 0;
  const report = {
    projectName: planName, verifiedAt, expectedFiles, buildLogFiles: buildLog.files,
    totalFiles: expectedFiles.length, existingFiles, missingFiles, emptyFiles, unsafePaths,
    delimiterErrors, todoCount, planFilesMissingFromBuildLog, buildLogFilesNotInPlan,
    duplicatePlanFiles, duplicateBuildLogFiles, projectNameMismatch, buildLogHashValid,
    planGateOpen, planHashValid, expectedPlanHash, actualPlanHash,
    result: passed ? 'PASS' : 'FAIL'
  };
  const reportText = renderVerifyReport(report);
  await writeAtomic(path.join(cwd, 'VERIFY_REPORT.md'), reportText);
  const reportHash = crypto.createHash('sha256').update(reportText, 'utf8').digest('hex');
  await writeAtomic(path.join(cwd, 'VIBE.md'), updateManifestAfterVerify(manifest, reportHash, verifiedAt, passed));
  if (passed) output.write('VERIFY PASS. Gate VERIFY OPEN. لا يبدأ REVIEW دون تفويض مستقل.\n');
  else output.write('VERIFY FAIL. أصلح الملفات في VERIFY_REPORT.md ثم شغّل start مرة أخرى.\n');
  return { status: passed ? 'passed' : 'failed', report, reportHash };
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

  if (argv[1] === '--reapprove-plan') {
    if (stage !== 'VERIFY' || !/^\s*-\s*\*\*Gate PLAN:\*\*\s*CLOSED\b/m.test(manifest)) {
      output.write('رفض إعادة اعتماد PLAN: هذا المسار متاح فقط من VERIFY بعد إغلاق Gate PLAN.\n');
      return { status: 'reapproval-not-allowed', stage };
    }
    output.write('إعادة اعتماد PLAN مطلوبة قبل استئناف BUILD وVERIFY.\n');
    const planStageManifest = manifest.replace(/^(\s*-\s*\*\*المرحلة الحالية:\*\*\s*)VERIFY\s*$/m, '$1PLAN');
    return runPlan({ cwd, manifest: planStageManifest, input, output });
  }

  if (stage === 'PLAN') return runPlan({ cwd, manifest, input, output });
  if (stage === 'BUILD') return runBuild({ cwd, manifest, output });
  if (stage === 'VERIFY') return runVerify({ cwd, manifest, output });

  if (stage !== 'DEFINE') {
    output.write('أنت الآن في مرحلة ' + stage + '. مرحلة DEFINE مغلقة. تنفيذ المراحل التالية سيأتي في خطوة لاحقة.\n');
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
  parseSpecForPlan,
  buildPlanTasks,
  renderPlan,
  updateManifestAfterPlanApproval,
  parsePlanForBuild,
  safeBuildPath,
  renderBuildFile,
  updateManifestAfterBuild,
  renderBuildLog,
  parseBuildLog,
  safeVerifyPath,
  resolveSafeVerifyPath,
  extractBuildLogHash,
  extractPlanHash,
  sha256Text,
  updateManifestAfterPlanIntegrityFailure,
  inspectVerifyFile,
  renderVerifyReport,
  updateManifestAfterVerify,
  runVerify,
  runBuild,
  runPlan,
  runStart
};
