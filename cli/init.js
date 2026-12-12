#!/usr/bin/env node
'use strict';

const fs = require('node:fs/promises');
const fsConstants = require('node:fs').constants;
const path = require('node:path');
const { createInterface } = require('node:readline/promises');
const { stdin, stdout } = require('node:process');

const PROJECT_TYPES = ['متجر', 'Dashboard', 'Landing', 'API'];
const ORCHESTRA_ROOT = path.resolve(__dirname, '..');

function parseProjectDetails(answer, suppliedName) {
  let type;
  let projectName = suppliedName;
  if (suppliedName) {
    type = answer.trim();
  } else {
    const separator = answer.indexOf(',');
    if (separator < 0) {
      throw new Error('أدخل النوع واسم المشروع مفصولين بفاصلة، مثال: متجر, my-store');
    }
    type = answer.slice(0, separator).trim();
    projectName = answer.slice(separator + 1).trim();
  }

  if (!PROJECT_TYPES.includes(type)) {
    throw new Error('نوع المشروع غير صالح. الخيارات: ' + PROJECT_TYPES.join(' / '));
  }
  if (!projectName || projectName.length > 80 ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(projectName) ||
      projectName === '.' || projectName === '..' ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(projectName)) {
    throw new Error('اسم المجلد غير صالح. استخدم أحرفاً إنجليزية أو أرقاماً أو شرطة أو نقطة أو underscore.');
  }
  return { type, projectName };
}

function parseGitHubRepository(repositoryUrl) {
  let parsed;
  try {
    parsed = new URL(repositoryUrl);
  } catch {
    throw new Error('رابط Vendor في registry-link.json غير صالح.');
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'github.com') {
    throw new Error('يجب أن يكون رابط Vendor رابط GitHub HTTPS رسمياً.');
  }
  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length !== 2 || parts.some(part => part === '.' || part === '..')) {
    throw new Error('رابط Vendor يجب أن يكون بصيغة https://github.com/owner/repository');
  }
  return { owner: parts[0], repo: parts[1] };
}

async function requestJson(url, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'vibe-orchestra-cli'
    }
  });
  if (!response.ok) {
    const error = new Error('تعذر قراءة فهرس Vendor من GitHub (HTTP ' + response.status + ').');
    error.status = response.status;
    throw error;
  }
  return response.json();
}

async function fetchVendorIndex(registry, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('يتطلب vibe-orchestra إصدار Node.js 18 أو أحدث لدعم fetch المدمج.');
  }
  const vendor = registry && registry.vendor;
  if (!vendor || typeof vendor.repository !== 'string' || typeof vendor.version !== 'string') {
    throw new Error('registry-link.json يجب أن يحتوي vendor.repository و vendor.version.');
  }

  const repoInfo = parseGitHubRepository(vendor.repository);
  const apiRoot = 'https://api.github.com/repos/' +
    encodeURIComponent(repoInfo.owner) + '/' + encodeURIComponent(repoInfo.repo);
  const metadata = await requestJson(apiRoot, fetchImpl);

  let tree;
  let resolvedRef = vendor.version;
  try {
    // Resolve the declared version first. Fall back only if v1 is not a Git ref.
    tree = await requestJson(apiRoot + '/git/trees/' +
      encodeURIComponent(vendor.version) + '?recursive=1', fetchImpl);
  } catch (error) {
    if (error.status !== 404) throw error;
    resolvedRef = metadata.default_branch;
    tree = await requestJson(apiRoot + '/git/trees/' +
      encodeURIComponent(metadata.default_branch) + '?recursive=1', fetchImpl);
  }

  if (!Array.isArray(tree.tree) || tree.truncated) {
    throw new Error('فهرس Vendor غير مكتمل؛ أوقف init لتجنب عرض قائمة ناقصة.');
  }

  const templates = tree.tree
    .filter(entry => entry.type === 'tree' && /^templates\/[^/]+$/.test(entry.path))
    .map(entry => entry.path)
    .sort((a, b) => a.localeCompare(b));

  const skills = tree.tree
    .filter(entry => entry.type === 'blob' && /(^|\/)SKILL\.md$/i.test(entry.path))
    .map(entry => entry.path.replace(/\/SKILL\.md$/i, ''))
    .sort((a, b) => a.localeCompare(b));

  if (templates.length === 0) {
    throw new Error('لم يعثر فهرس Vendor على أي Template داخل templates/.');
  }
  return {
    templates,
    skills,
    repository: vendor.repository,
    version: vendor.version,
    resolvedRef
  };
}

function chooseTemplate(answer, templates) {
  const value = answer.trim();
  const numeric = Number(value);
  if (Number.isInteger(numeric) && numeric >= 1 && numeric <= templates.length) {
    return templates[numeric - 1];
  }
  const normalized = value.replace(/^templates\//, '');
  const match = templates.find(item =>
    item === value || item === 'templates/' + normalized || item === 'templates/' + value
  );
  if (!match) {
    throw new Error('اختيار Template غير صالح. أعد تشغيل الأمر واختر رقماً من القائمة.');
  }
  return match;
}

function chooseSkills(answer, skills) {
  const value = answer.trim().toLowerCase();
  if (!value || value === '0' || value === 'none' || value === 'لا شيء') return [];
  if (value === 'all' || value === 'الكل') return [...skills];

  const selections = value.split(',').map(item => item.trim()).filter(Boolean);
  const chosen = [];
  for (const selection of selections) {
    const numeric = Number(selection);
    let skill;
    if (Number.isInteger(numeric) && numeric >= 1 && numeric <= skills.length) {
      skill = skills[numeric - 1];
    } else {
      skill = skills.find(item =>
        item.toLowerCase() === selection || item.toLowerCase().endsWith('/' + selection)
      );
    }
    if (!skill) {
      throw new Error('اختيار Skill غير صالح: ' + selection +
        '. أعد تشغيل الأمر واختر أرقاماً من القائمة.');
    }
    if (!chosen.includes(skill)) chosen.push(skill);
  }
  return chosen;
}

async function copyRequiredAssets(projectDirectory, orchestraRoot = ORCHESTRA_ROOT) {
  const copies = [
    [path.join(orchestraRoot, '.mcp.json'), path.join(projectDirectory, '.mcp.json'), 'file'],
    [path.join(orchestraRoot, 'orchestrator', 'orchestrator-skill.md'),
      path.join(projectDirectory, '.vibe', 'orchestrator-skill.md'), 'file'],
    [path.join(orchestraRoot, 'mods'), path.join(projectDirectory, '.vibe', 'mods'), 'directory'],
    [path.join(orchestraRoot, 'orchestrator', 'stages'),
      path.join(projectDirectory, '.vibe', 'stages'), 'directory'],
    [path.join(orchestraRoot, 'orchestrator', 'gates'),
      path.join(projectDirectory, '.vibe', 'gates'), 'directory']
  ];

  for (const [source, destination, kind] of copies) {
    const stat = await fs.stat(source).catch(() => null);
    if (!stat || (kind === 'file' && !stat.isFile()) ||
        (kind === 'directory' && !stat.isDirectory())) {
      throw new Error('ملف أو مجلد Orchestra المطلوب غير موجود: ' +
        path.relative(orchestraRoot, source));
    }
    await fs.mkdir(path.dirname(destination), { recursive: true });
    if (kind === 'file') {
      await fs.copyFile(source, destination, fsConstants.COPYFILE_EXCL);
    } else {
      await fs.cp(source, destination, {
        recursive: true,
        errorOnExist: true,
        force: false
      });
    }
  }
}

function buildProjectManifest({ projectName, type, template, skills, vendor }) {
  const selectedSkills = skills.length
    ? skills.map(skill => '- `' + skill + '`').join('\n')
    : '- لا توجد Skills محددة';
  return '# VIBE Project\n\n' +
    '- **اسم المشروع:** ' + projectName + '\n' +
    '- **نوع المشروع:** ' + type + '\n' +
    '- **Template المختار:** `' + template + '`\n' +
    '- **Skills المختارة:**\n' + selectedSkills + '\n' +
    '- **رابط Vendor:** ' + vendor.repository + '\n' +
    '- **نسخة Vendor:** ' + vendor.version + '\n' +
    '- **المرحلة الحالية:** DEFINE\n';
}

async function runInit({
  argv = process.argv.slice(2),
  cwd = process.cwd(),
  orchestraRoot = ORCHESTRA_ROOT,
  fetchImpl = globalThis.fetch,
  input = stdin,
  output = stdout
} = {}) {
  if (argv[0] !== 'init') {
    throw new Error('الاستخدام: npx vibe-orchestra init [project-name]');
  }

  const suppliedName = argv[1];
  const readline = createInterface({ input, output });
  let projectDirectory;
  let createdDirectory = false;

  try {
    const registryContent = await fs.readFile(
      path.join(orchestraRoot, 'registry-link.json'), 'utf8'
    );
    const registry = JSON.parse(registryContent);
    const vendor = await fetchVendorIndex(registry, fetchImpl);
    if (vendor.resolvedRef !== vendor.version) {
      output.write('تنبيه: لم يُعثر على Git ref للنسخة ' + vendor.version +
        '؛ ستُقرأ قوائم Vendor من الفرع ' + vendor.resolvedRef + '.\\n');
    }

    // Exactly three interactive questions. Without an argument, Q1 collects
    // the project name alongside its required project type.
    const firstPrompt = suppliedName
      ? 'ما نوع المشروع؟ ' + PROJECT_TYPES.join(' / ') + ': '
      : 'ما نوع المشروع؟ ' + PROJECT_TYPES.join(' / ') +
        '\nأدخل النوع واسم المجلد مفصولين بفاصلة (مثال: متجر, my-store): ';
    const projectDetails = parseProjectDetails(
      await readline.question(firstPrompt), suppliedName
    );

    output.write('\nالقوالب المتاحة في Vendor:\n');
    vendor.templates.forEach((template, index) =>
      output.write('  ' + (index + 1) + '. ' + template + '\n')
    );
    const template = chooseTemplate(
      await readline.question('أي Template تريد؟ أدخل الرقم أو المسار: '),
      vendor.templates
    );

    output.write('\nSkills المتاحة في Vendor:\n');
    vendor.skills.forEach((skill, index) =>
      output.write('  ' + (index + 1) + '. ' + skill + '\n')
    );
    const skillsAnswer = await readline.question(
      'أي Skills تريد؟ أدخل الأرقام مفصولة بفاصلة، أو all، أو 0 لعدم الاختيار: '
    );
    const skills = chooseSkills(skillsAnswer, vendor.skills);

    projectDirectory = path.resolve(cwd, projectDetails.projectName);
    if (path.dirname(projectDirectory) !== path.resolve(cwd)) {
      throw new Error('يجب أن يكون اسم المشروع مجلداً مباشراً داخل مسار التشغيل الحالي.');
    }

    try {
      await fs.mkdir(projectDirectory, { recursive: false });
      createdDirectory = true;
    } catch (error) {
      if (error.code === 'EEXIST') {
        throw new Error('المجلد موجود مسبقاً ولن يتم استبداله: ' +
          projectDetails.projectName);
      }
      throw error;
    }

    await copyRequiredAssets(projectDirectory, orchestraRoot);
    const manifest = buildProjectManifest({
      projectName: projectDetails.projectName,
      type: projectDetails.type,
      template,
      skills,
      vendor
    });
    await fs.writeFile(path.join(projectDirectory, 'VIBE.md'), manifest, {
      encoding: 'utf8',
      flag: 'wx'
    });

    output.write('\nتم إنشاء مشروعك. ابدأ من مرحلة DEFINE. اقرأ .vibe/orchestrator-skill.md\n');
    return {
      projectDirectory,
      projectName: projectDetails.projectName,
      type: projectDetails.type,
      template,
      skills
    };
  } catch (error) {
    if (createdDirectory && projectDirectory) {
      await fs.rm(projectDirectory, { recursive: true, force: true }).catch(() => {});
    }
    throw error;
  } finally {
    readline.close();
  }
}

if (require.main === module) {
  runInit().catch(error => {
    console.error('\nخطأ: ' + error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  PROJECT_TYPES,
  parseProjectDetails,
  parseGitHubRepository,
  fetchVendorIndex,
  chooseTemplate,
  chooseSkills,
  copyRequiredAssets,
  buildProjectManifest,
  runInit
};
