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
    const filesSection = section.match(/^\s*-\s*الملفات التي ستُنشأ:\s*\r?\n([\s\S]*?)(?=^\s*-\s*الاعتماديات:|$)/m);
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
  if (!/^\s*-\s*\*\*Gate PLAN:\*\*\s*OPEN\b/m.test(manifest)) {
    output.write('رفض: لا يمكن بدء BUILD قبل الموافقة الصريحة على الخطة وفتح Gate PLAN.\n');
    return { status: 'plan-gate-closed' };
  }
  let planText;
  try { planText = await fs.readFile(path.join(cwd, 'PLAN.md'), 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') {
      output.write('لا يوجد PLAN.md. شغّل PLAN أولاً.\n');
      return { status: 'missing-plan' };
    }
    throw error;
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
  const buildLog = renderBuildLog(plan.projectName, plan.tasks.length, createdFiles, builtAt);
  await writeAtomic(path.join(cwd, 'BUILD_LOG.md'), buildLog);
  const checksum = crypto.createHash('sha256').update(buildLog, 'utf8').digest('hex');
  await writeAtomic(path.join(cwd, 'VIBE.md'), updateManifestAfterBuild(manifest, checksum, builtAt));
  output.write('تم إنشاء هيكل المشروع. المرحلة التالية: VERIFY.\n');
  return { status: 'built', taskCount: plan.tasks.length, createdFiles, builtAt, checksum };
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

  if (stage === 'PLAN') return runPlan({ cwd, manifest, input, output });
  if (stage === 'BUILD') return runBuild({ cwd, manifest, output });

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
  runBuild,
  runPlan,
  runStart
};
