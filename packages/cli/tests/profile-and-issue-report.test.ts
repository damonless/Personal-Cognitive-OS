import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, it } from 'node:test';
import {
  CLI_EXIT_CODES,
  ISSUE_REPORT_PATH_CATCHALL_REGEXES,
  buildIssueReportOutcome,
  resolveCliPackageVersion,
  runCli,
} from '@pcos/cli';
import { PUBLIC_PII_RULES, STRONG_PREFIX_SECRET_RULES, hasUnsafeRegex } from '@pcos/gatekeeper';
import { loadPalaceConfig, parsePcosYaml, resolveInstallProfile, stringifyPcosYaml } from '@pcos/palace-fs';

interface CliResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly json: { ok: boolean; data: Record<string, unknown>; meta?: { warnings?: string[] } } | null;
}

async function execCli(argv: readonly string[], cwd: string): Promise<CliResult> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, { stdout: (s) => out.push(s), stderr: (s) => err.push(s), cwd });
  const stdout = out.join('');
  return {
    code,
    stdout,
    stderr: err.join(''),
    json: argv.includes('--json') ? (JSON.parse(stdout.trim()) as CliResult['json']) : null,
  };
}

function makeCnResidentId(stem17: string): string {
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const checks = '10X98765432';
  let sum = 0;
  for (let i = 0; i < 17; i += 1) sum += Number(stem17[i]) * weights[i]!;
  return `${stem17}${checks[sum % 11]}`;
}

function buildSecretVectors(): Array<{ readonly id: string; readonly value: string }> {
  const pemBegin = `-----BEGIN RSA ${'PRIVATE'} KEY-----`;
  const pemEnd = `-----END RSA ${'PRIVATE'} KEY-----`;
  return [
    { id: 'secret-private-key-block', value: `${pemBegin}\nMIIEowIBAAKCAQEA\n${pemEnd}` },
    { id: 'secret-openai-api-sk', value: `${'sk'}-proj-${'A'.repeat(24)}` },
    { id: 'secret-github-token', value: `${'gh'}p_${'b'.repeat(24)}` },
    { id: 'secret-github-pat', value: `${'github'}_pat_${'c'.repeat(24)}` },
    { id: 'secret-aws-access-key', value: `${'AK'}IA1234567890ABCDEF` },
    { id: 'secret-feishu-app-secret', value: `app_sec${'ret'}=Zz1234567890AbCdEf` },
    { id: 'secret-feishu-cli-secret', value: `cli_${'a1b2c3d4e5f6g7'}:"${'9'.repeat(22)}"` },
    { id: 'secret-google-api-key', value: `${'AI'}za${'x'.repeat(35)}` },
    { id: 'secret-slack-token', value: `${'xox'}b-1234567890-1234567890` },
    { id: 'secret-slack-webhook', value: `https://hooks.slack.com/ser${'vices'}/T12345678/B12345678/${'k'.repeat(24)}` },
    { id: 'secret-feishu-webhook', value: `https://open.feishu.cn/open-apis/bot/v2/ho${'ok'}/12345678-1234-1234-1234-1234567890ab` },
    { id: 'secret-gitlab-pat', value: `${'gl'}pat-${'m'.repeat(22)}` },
    { id: 'secret-huggingface-token', value: `${'h'}f_${'n'.repeat(24)}` },
    { id: 'secret-npm-token', value: `${'np'}m_${'p'.repeat(32)}` },
    { id: 'secret-pypi-token', value: `${'pyp'}i-AgE${'q'.repeat(24)}` },
    { id: 'secret-stripe-live-key', value: `sk_li${'ve'}_${'r'.repeat(24)}` },
    { id: 'secret-sendgrid-key', value: `S${'G'}.${'s'.repeat(18)}.${'t'.repeat(18)}` },
    { id: 'secret-digitalocean-token', value: `${'dop'}_v1_${'a1b2c3d4'.repeat(8)}` },
  ];
}

function buildPiiVectors(): Array<{ readonly id: string; readonly value: string }> {
  return [
    { id: 'pii-email', value: `${'alice'}@${'corp-demo.io'}` },
    { id: 'pii-cn-mobile', value: `${'138'}${'1234'}${'5678'}` },
    { id: 'pii-rfc1918-ipv4', value: `${'192.168'}.1.55` },
    { id: 'pii-cn-id-18', value: makeCnResidentId(`${'110101'}${'19900101'}${'001'}`) },
  ];
}

describe('@pcos/cli install_profile & doctor --issue-report', () => {
  it('defaults legacy local.yaml without install_profile to core and honors PCOS_LOCAL_OVERRIDE_JSON merge', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-profile-legacy-'));
    const palaceDir = path.join(tmp, 'palace');
    try {
      const initRes = await execCli(['init', '--dir', palaceDir, '--json'], tmp);
      assert.equal(initRes.code, CLI_EXIT_CODES.OK);
      const localPath = path.join(palaceDir, '.pcos', 'local.yaml');
      const raw = parsePcosYaml(fs.readFileSync(localPath, 'utf8'));
      delete raw['install_profile'];
      fs.writeFileSync(localPath, stringifyPcosYaml(raw), 'utf8');

      const legacyCfg = loadPalaceConfig(palaceDir);
      assert.equal(resolveInstallProfile(legacyCfg.localBinding), 'core');
      assert.equal(resolveInstallProfile(null), 'core');

      const overrideProfile = loadPalaceConfig(palaceDir, {
        localOverrideJson: JSON.stringify({
          schema_version: 1,
          machine_id: 'override-host',
          install_profile: 'full',
          bindings: { EXTRA_DIR: path.join(tmp, 'extra') },
          host_targets: {},
          repo_roots: {},
        }),
      });
      assert.equal(resolveInstallProfile(overrideProfile.localBinding), 'full');
      assert.equal(overrideProfile.localBinding?.host_targets, undefined);
      assert.equal(overrideProfile.localBinding?.repo_roots, undefined);

      const inheritOverride = loadPalaceConfig(palaceDir, {
        localOverrideJson: JSON.stringify({
          schema_version: 1,
          machine_id: 'override-host',
          bindings: {},
        }),
      });
      assert.equal(resolveInstallProfile(inheritOverride.localBinding), 'core');

      raw['install_profile'] = 'obsidian';
      fs.writeFileSync(localPath, stringifyPcosYaml(raw), 'utf8');
      const inheritedObsidian = loadPalaceConfig(palaceDir, {
        localOverrideJson: JSON.stringify({ schema_version: 1, machine_id: 'override-host', bindings: {} }),
      });
      assert.equal(resolveInstallProfile(inheritedObsidian.localBinding), 'obsidian');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('persists --profile, rejects invalid --profile with zero files created, and stays idempotent on re-init', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-profile-init-'));
    try {
      for (const badFlags of [
        ['--profile', 'bogus'],
        ['--profile', ''],
        ['--profile'],
        ['--profile', 'core', '--profile', 'full'],
      ]) {
        const badDir = path.join(tmp, `bad-${Math.random().toString(16).slice(2, 8)}`);
        const res = await execCli(['init', '--dir', badDir, ...badFlags, '--json'], tmp);
        assert.equal(res.code, CLI_EXIT_CODES.INVALID_ARGS);
        assert.equal(fs.existsSync(badDir), false);
      }

      const palaceDir = path.join(tmp, 'palace-obsidian');
      const firstJson = await execCli(['init', '--dir', palaceDir, '--profile', 'obsidian', '--json'], tmp);
      assert.equal(firstJson.code, CLI_EXIT_CODES.OK);
      assert.equal(firstJson.json?.data['install_profile'], 'obsidian');

      const localPath = path.join(palaceDir, '.pcos', 'local.yaml');
      const seeded = parsePcosYaml(fs.readFileSync(localPath, 'utf8'));
      seeded['host_targets'] = { cursor: path.join(tmp, 'CURSOR.md') };
      seeded['repo_roots'] = { 'demo-repo': path.join(tmp, 'demo-repo') };
      seeded['enabled_optional_watchers'] = ['obsidian-sync'];
      (seeded['bindings'] as Record<string, string>)['CUSTOM_ROOT'] = path.join(tmp, 'custom-root');
      fs.writeFileSync(localPath, stringifyPcosYaml(seeded), 'utf8');

      const reinitHuman = await execCli(['init', '--dir', palaceDir], tmp);
      assert.equal(reinitHuman.code, CLI_EXIT_CODES.OK);
      assert.match(reinitHuman.stdout, /install_profile\s*\|\s*obsidian/);

      const afterReinit = parsePcosYaml(fs.readFileSync(localPath, 'utf8'));
      assert.equal(afterReinit['install_profile'], 'obsidian');
      assert.deepEqual(afterReinit['host_targets'], { cursor: path.join(tmp, 'CURSOR.md') });
      assert.deepEqual(afterReinit['repo_roots'], { 'demo-repo': path.join(tmp, 'demo-repo') });
      assert.deepEqual(afterReinit['enabled_optional_watchers'], ['obsidian-sync']);
      assert.equal((afterReinit['bindings'] as Record<string, string>)['CUSTOM_ROOT'], path.join(tmp, 'custom-root'));

      const upgradeFull = await execCli(['init', '--dir', palaceDir, '--profile', 'full', '--json'], tmp);
      assert.equal(upgradeFull.code, CLI_EXIT_CODES.OK);
      assert.equal(upgradeFull.json?.data['install_profile'], 'full');
      assert.equal(parsePcosYaml(fs.readFileSync(localPath, 'utf8'))['install_profile'], 'full');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('preserves install_profile, host_targets, repo_roots, and watchers across mount and unmount lifecycles', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-profile-mount-'));
    const palaceDir = path.join(tmp, 'palace');
    const packDir = path.join(tmp, 'pack');
    fs.mkdirSync(packDir, { recursive: true });
    fs.writeFileSync(path.join(packDir, 'note.md'), '# Pack Note\n\nBody.\n', 'utf8');
    try {
      await execCli(['init', '--dir', palaceDir, '--profile', 'full', '--json'], tmp);
      const localPath = path.join(palaceDir, '.pcos', 'local.yaml');
      const seeded = parsePcosYaml(fs.readFileSync(localPath, 'utf8'));
      const hostTargets = { cursor: path.join(tmp, 'CURSOR.md') };
      const repoRoots = { 'sample-repo': path.join(tmp, 'sample-repo') };
      const watchers = ['assets-watcher'];
      seeded['host_targets'] = hostTargets;
      seeded['repo_roots'] = repoRoots;
      seeded['enabled_optional_watchers'] = watchers;
      fs.writeFileSync(localPath, stringifyPcosYaml(seeded), 'utf8');

      const assertPreserved = () => {
        const cur = parsePcosYaml(fs.readFileSync(localPath, 'utf8'));
        assert.equal(cur['install_profile'], 'full');
        assert.deepEqual(cur['host_targets'], hostTargets);
        assert.deepEqual(cur['repo_roots'], repoRoots);
        assert.deepEqual(cur['enabled_optional_watchers'], watchers);
      };

      assert.equal((await execCli(['mount', '--palace', palaceDir, '--id', 'ext-pack', '--path', packDir, '--json'], tmp)).code, CLI_EXIT_CODES.OK);
      assertPreserved();
      assert.equal((await execCli(['unmount', '--palace', palaceDir, '--id', 'ext-pack', '--json'], tmp)).code, CLI_EXIT_CODES.OK);
      assertPreserved();
      assert.equal((await execCli(['mount', '--palace', palaceDir, '--id', 'ext-pack', '--path', packDir, '--json'], tmp)).code, CLI_EXIT_CODES.OK);
      assertPreserved();
      assert.equal((await execCli(['unmount', '--palace', palaceDir, '--id', 'ext-pack', '--remove-slot', '--json'], tmp)).code, CLI_EXIT_CODES.OK);
      assertPreserved();
      assert.equal((await execCli(['mount', '--palace', palaceDir, '--id', 'ext-pack', '--path', packDir, '--json'], tmp)).code, CLI_EXIT_CODES.OK);
      assertPreserved();
      assert.equal((await execCli(['unmount', '--palace', palaceDir, '--id', 'ext-pack', '--purge', '--json'], tmp)).code, CLI_EXIT_CODES.OK);
      assertPreserved();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('emits profile-aware optional layer statuses and zero-WARN first-run for obsidian/full profiles', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-profile-doctor-'));
    const coreDir = path.join(tmp, 'palace-core');
    const obsStarterDir = path.join(tmp, 'palace-obs-starter');
    const fullDir = path.join(tmp, 'palace-full');
    try {
      await execCli(['init', '--dir', coreDir, '--profile', 'core', '--json'], tmp);
      const coreDoc = await execCli(['doctor', '--palace', coreDir, '--json'], tmp);
      assert.equal(coreDoc.code, CLI_EXIT_CODES.OK);
      assert.deepEqual(coreDoc.json?.data['optional_layers'], {
        obsidian: { layer: 'layer-b', status: 'skipped_by_profile' },
        cataloging_assets: { layer: 'layer-c', status: 'skipped_by_profile' },
      });
      assert.equal((coreDoc.json?.meta?.warnings ?? []).length, 0);

      for (const extraArgs of [[], ['--starter']] as const) {
        const usePalaceFlag = extraArgs.length > 0;
        const target = usePalaceFlag ? obsStarterDir : path.join(tmp, 'palace-obs');
        const dirFlag = usePalaceFlag ? '--palace' : '--dir';
        const initRes = await execCli(['init', dirFlag, target, '--profile', 'obsidian', ...extraArgs, '--json'], tmp);
        assert.equal(initRes.code, CLI_EXIT_CODES.OK);
        assert.equal(fs.existsSync(path.join(target, '.obsidian')), false);
        assert.match(fs.readFileSync(path.join(target, '.gitignore'), 'utf8'), /\.obsidian\/graph\.json/);

        const obsJson = await execCli(['doctor', '--palace', target, '--json'], tmp);
        assert.equal(obsJson.code, CLI_EXIT_CODES.OK);
        assert.deepEqual(obsJson.json?.data['optional_layers'], {
          obsidian: { layer: 'layer-b', status: 'pending_first_open' },
          cataloging_assets: { layer: 'layer-c', status: 'skipped_by_profile' },
        });
        assert.deepEqual(obsJson.json?.meta?.warnings ?? [], []);

        const obsHuman = await execCli(['doctor', '--palace', target], tmp);
        assert.equal(obsHuman.code, CLI_EXIT_CODES.OK);
        assert.match(obsHuman.stdout, /^\[OK\] Palace Health Score: 100\/100/m);
        assert.equal(obsHuman.stdout.includes('[WARN]'), false);
        assert.equal(obsHuman.stderr, '');
        assert.match(obsHuman.stdout, /Info: Optional Layer B \(\.obsidian\/\) is pending first open/);
        assert.equal(fs.existsSync(path.join(target, '.obsidian')), false);

        const obsReportJson = await execCli(['doctor', '--palace', target, '--issue-report', '--json'], tmp);
        assert.equal(obsReportJson.code, CLI_EXIT_CODES.OK);
        assert.equal((obsReportJson.json?.data['optional_layers'] as Record<string, { status: string }>)['obsidian']?.status, 'pending_first_open');
        assert.deepEqual(obsReportJson.json?.data['sanitized_warnings'], []);
        const obsReportMd = await execCli(['doctor', '--palace', target, '--issue-report'], tmp);
        assert.equal(obsReportMd.code, CLI_EXIT_CODES.OK);
        assert.equal(obsReportMd.stderr, '');
        assert.match(obsReportMd.stdout, /\| obsidian \| layer-b \| pending_first_open \|/);
        assert.match(obsReportMd.stdout, /## Warnings\r?\n- none/);
      }

      const obsidianPath = path.join(obsStarterDir, '.obsidian');
      fs.writeFileSync(obsidianPath, 'blocking file', 'utf8');
      const obsCollision = await execCli(['doctor', '--palace', obsStarterDir, '--json'], tmp);
      assert.equal((obsCollision.json?.data['optional_layers'] as Record<string, { status: string }>)['obsidian']?.status, 'missing');
      assert.ok((obsCollision.json?.meta?.warnings ?? []).some((w) => /Layer B \(\.obsidian\/\) is not an accessible directory/.test(w)));
      const obsCollisionHuman = await execCli(['doctor', '--palace', obsStarterDir], tmp);
      assert.match(obsCollisionHuman.stdout, /^\[WARN\]/m);
      assert.match(obsCollisionHuman.stderr, /Layer B \(\.obsidian\/\) is not an accessible directory/);
      assert.equal(obsCollisionHuman.stdout.includes('pending first open'), false);

      fs.rmSync(obsidianPath);
      const linkedVaultDir = path.join(tmp, 'external-obsidian-cfg');
      fs.mkdirSync(linkedVaultDir, { recursive: true });
      fs.symlinkSync(linkedVaultDir, obsidianPath, process.platform === 'win32' ? 'junction' : 'dir');
      const obsLinked = await execCli(['doctor', '--palace', obsStarterDir, '--json'], tmp);
      assert.equal((obsLinked.json?.data['optional_layers'] as Record<string, { status: string }>)['obsidian']?.status, 'present');
      assert.deepEqual(obsLinked.json?.meta?.warnings ?? [], []);

      fs.rmSync(linkedVaultDir, { recursive: true, force: true });
      const obsBrokenLink = await execCli(['doctor', '--palace', obsStarterDir, '--json'], tmp);
      assert.equal((obsBrokenLink.json?.data['optional_layers'] as Record<string, { status: string }>)['obsidian']?.status, 'missing');
      assert.ok((obsBrokenLink.json?.meta?.warnings ?? []).some((w) => /Layer B \(\.obsidian\/\) is not an accessible directory/.test(w)));

      fs.rmSync(obsidianPath);
      fs.mkdirSync(obsidianPath, { recursive: true });
      const obsPresent = await execCli(['doctor', '--palace', obsStarterDir, '--json'], tmp);
      assert.equal((obsPresent.json?.data['optional_layers'] as Record<string, { status: string }>)['obsidian']?.status, 'present');
      assert.deepEqual(obsPresent.json?.meta?.warnings ?? [], []);
      const obsPresentHuman = await execCli(['doctor', '--palace', obsStarterDir], tmp);
      assert.equal(obsPresentHuman.stdout.includes('pending first open'), false);

      await execCli(['init', '--dir', fullDir, '--profile', 'full', '--json'], tmp);
      const fullInit = await execCli(['doctor', '--palace', fullDir, '--json'], tmp);
      assert.deepEqual(fullInit.json?.data['optional_layers'], {
        obsidian: { layer: 'layer-b', status: 'pending_first_open' },
        cataloging_assets: { layer: 'layer-c', status: 'present' },
      });
      assert.deepEqual(fullInit.json?.meta?.warnings ?? [], []);

      const assetsManifest = path.join(fullDir, '.pcos', 'assets', 'manifest.yaml');
      fs.rmSync(assetsManifest);
      const fullMissing = await execCli(['doctor', '--palace', fullDir, '--json'], tmp);
      assert.deepEqual(fullMissing.json?.data['optional_layers'], {
        obsidian: { layer: 'layer-b', status: 'pending_first_open' },
        cataloging_assets: { layer: 'layer-c', status: 'missing' },
      });
      assert.ok((fullMissing.json?.meta?.warnings ?? []).some((w) => w.includes('Layer C')));
      assert.ok(!(fullMissing.json?.meta?.warnings ?? []).some((w) => w.includes('Layer B')));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('produces zero-leak --issue-report across all 18 secrets, 4 PII rules, paths, URIs, and identities', async () => {
    const secretVectors = buildSecretVectors();
    const piiVectors = buildPiiVectors();
    assert.equal(secretVectors.length, STRONG_PREFIX_SECRET_RULES.length);
    assert.equal(piiVectors.length, PUBLIC_PII_RULES.length);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-issue-rep-'));
    const palaceDir = path.join(tmp, 'my 宫殿 palace');
    const roDir = path.join(tmp, 'secret-ro-mount');
    const customBindDir = path.join(tmp, 'corp-vault-dir');
    const privateMountId = 'corp-secret-mount';
    const privatePalaceId = 'acme-private-palace';
    const privateMachineId = 'dev-laptop-x99';
    const customBindingKey = 'CORP_VAULT_ROOT';
    const privateRepoKey = 'private-mono-repo';
    fs.mkdirSync(roDir, { recursive: true });
    fs.mkdirSync(customBindDir, { recursive: true });
    const osUser = (() => {
      try { return os.userInfo().username; } catch { return ''; }
    })();
    const osHost = os.hostname();
    const uncWin = `\\\\corp-fileserver\\dept\\plan.pdf`;
    const uncPosix = `//corp-fileserver/dept/plan.pdf`;
    const drivePath = `D:\\SecretWork\\brief.md`;
    const posixSysPath = `/var/private-corp/report.md`;
    const fileUriWithCjk = pathToFileURL(path.join(palaceDir, 'secret-file.md')).href;
    const unlistedFileUri = 'file:///D:/UnlistedCorp/brief.md';

    try {
      await execCli(['init', '--dir', palaceDir, '--palace-id', privatePalaceId, '--machine-id', privateMachineId, '--json'], tmp);
      const localPath = path.join(palaceDir, '.pcos', 'local.yaml');
      const localObj = parsePcosYaml(fs.readFileSync(localPath, 'utf8'));
      (localObj['bindings'] as Record<string, string>)[customBindingKey] = customBindDir;
      localObj['repo_roots'] = { [privateRepoKey]: path.join(tmp, 'corp-repo') };
      fs.writeFileSync(localPath, stringifyPcosYaml(localObj), 'utf8');
      fs.writeFileSync(path.join(roDir, 'ro-secret.md'), '---\nid: ro-secret\ntype: domain\ntitle: RO Secret\nstatus: active\nupdated: 2026-12-30\nsummary: RO doc.\n---\n\nBody.\n', 'utf8');
      assert.equal((await execCli(['mount', '--palace', palaceDir, '--id', privateMountId, '--path', roDir, '--mode', 'ro', '--json'], tmp)).code, CLI_EXIT_CODES.OK);

      const cliAssetRefs = [
        ...secretVectors.filter((v) => v.id !== 'secret-private-key-block').map((v) => `local://\${ASSETS_ROOT}/tok/${encodeURI(v.value)}`),
        ...piiVectors.map((v) => `local://\${ASSETS_ROOT}/pii/${v.value}`),
        `local://\${ASSETS_ROOT}/meta/${privatePalaceId}_${privateMachineId}_${osHost}_${osUser || 'usr'}_${customBindingKey}_${privateRepoKey}`,
        `local://\${ASSETS_ROOT}/uri/${fileUriWithCjk}`,
      ];
      // Insert safe asset_refs without spaces so CoreFrontmatter validates cleanly on disk.
      const diskRefs = cliAssetRefs
        .filter((u) => !/\s/.test(u) && !u.includes('"'))
        .slice(0, 12);
      const ring0Note = path.join(palaceDir, '30-Research', 'leak-probe.md');
      fs.mkdirSync(path.dirname(ring0Note), { recursive: true });
      fs.writeFileSync(
        ring0Note,
        [
          '---',
          'id: leak-probe',
          'type: research',
          'title: Leak Probe',
          'status: active',
          'updated: 2026-12-30',
          'summary: Probe broken links for zero-leak redaction.',
          'asset_refs:',
          ...diskRefs.map((r) => `  - "${r.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`),
          '---',
          '',
          `Cross link [[${privateMountId}:ro-secret]]`,
          '',
        ].join('\n'),
        'utf8'
      );

      const cliJson = await execCli(['doctor', '--palace', palaceDir, '--include-ro', '--issue-report', '--json'], tmp);
      const cliHuman = await execCli(['doctor', '--palace', palaceDir, '--include-ro', '--issue-report'], tmp);
      assert.equal(cliJson.code, CLI_EXIT_CODES.OK);
      assert.equal(cliHuman.code, CLI_EXIT_CODES.OK);
      assert.equal(cliJson.json?.data['issue_report'], true);
      assert.equal(cliJson.json?.data['redaction_applied'], true);
      assert.equal((cliJson.json?.data['environment'] as Record<string, unknown>)['pcos_version'], resolveCliPackageVersion());
      const sanitizedHealth = cliJson.json?.data['sanitized_health'] as Record<string, unknown>;
      const mountStats = sanitizedHealth['mount_stats'] as Record<string, Record<string, unknown>>;
      assert.ok('mount-1' in mountStats);
      assert.equal(privateMountId in mountStats, false);
      assert.equal(mountStats['mount-1']?.['mode'], 'ro');
      const details = sanitizedHealth['broken_link_details'] as Array<Record<string, unknown>>;
      assert.ok(details.length > 0);
      assert.equal('src_rel_path' in details[0]!, false);

      // Direct scrubber run covers multi-line PEM + all 18 secrets + all 4 PII + UNC/drive/POSIX/URL + safe keeps.
      const cfg = loadPalaceConfig(palaceDir);
      const direct = buildIssueReportOutcome({
        palaceRoot: palaceDir,
        manifestPalaceId: privatePalaceId,
        localBinding: cfg.localBinding,
        mounts: cfg.registry.list(),
        installProfile: 'core',
        optionalLayers: {
          obsidian: { layer: 'layer-b', status: 'skipped_by_profile' },
          cataloging_assets: { layer: 'layer-c', status: 'skipped_by_profile' },
        },
        rawWarnings: [`Warning from ${osHost} by ${osUser} at ${palaceDir} (${privateMountId})`],
        dbIsolated: true,
        palaceDbExists: true,
        telemetryDbExists: true,
        health: {
          score: 50,
          total_docs: 2,
          active_docs: 2,
          inbox_backlog: 0,
          broken_links: 1,
          stale_anchors: 0,
          decay_candidates: 0,
          duplicate_pairs: 0,
          avg_summary_length: 20,
          summary_over_120_count: 0,
          mount_stats: {
            ring0: { ring: 'ring-0', mode: 'gated-rw', total_docs: 1, broken_links: 1, duplicate_pairs: 0, decay_candidates: 0 },
            [privateMountId]: { ring: 'ring-2', mode: 'ro', total_docs: 1, broken_links: 0, duplicate_pairs: 0, decay_candidates: 0 },
          },
          readonly_mount_stats: {
            [privateMountId]: { total_docs: 1, broken_links: 0, duplicate_pairs: 0, decay_candidates: 0 },
          },
          cross_ring_dependencies: [
            { src_doc_key: 'ring0:leak-probe', src_ring: 'ring-0', target_ref: `${privateMountId}:ro-secret`, target_mount_id: privateMountId, target_ring: 'ring-2' },
          ],
          broken_link_details: [
            ...secretVectors.map((v) => ({ source: 'edge' as const, src_doc_key: `${privateMountId}:sec`, src_rel_path: 'secret/dir.md', target_ref: v.value })),
            ...piiVectors.map((v) => ({ source: 'edge' as const, src_doc_key: 'ring0:pii', src_rel_path: 'pii/dir.md', target_ref: v.value })),
            { source: 'asset_ref', src_doc_key: 'ring0:paths', src_rel_path: 'p/dir.md', target_ref: `${palaceDir} ${customBindDir} ${fileUriWithCjk} ${unlistedFileUri} ${uncWin} ${uncPosix} ${drivePath} ${posixSysPath} ${os.homedir()} ${os.tmpdir()}` },
            { source: 'edge', src_doc_key: 'ring0:ids', src_rel_path: 'i/dir.md', target_ref: `${privatePalaceId} ${privateMachineId} ${osHost} ${osUser} ${customBindingKey} ${privateRepoKey} ${privateMountId}` },
            { source: 'edge', src_doc_key: 'ring0:safe', src_rel_path: 's/dir.md', target_ref: `demo@example.com https://example.com/docs/page local://\${ASSETS_ROOT}/10-Documents/missing.pdf ${'110101'}${'19900101'}0010` },
          ],
        },
      });

      const cliCombined = `${cliJson.stdout}\n${cliHuman.stdout}\n${cliHuman.stderr}`;
      const directCombined = `${JSON.stringify(direct.data)}\n${(direct.humanLines ?? []).join('\n')}\n${(direct.warnings ?? []).join('\n')}`;
      const forbiddenTokens = [
        ...secretVectors.map((v) => v.value),
        ...piiVectors.map((v) => v.value),
        palaceDir,
        customBindDir,
        roDir,
        fileUriWithCjk,
        unlistedFileUri,
        uncWin,
        uncPosix,
        drivePath,
        posixSysPath,
        os.homedir(),
        os.tmpdir(),
        privatePalaceId,
        privateMachineId,
        privateMountId,
        customBindingKey,
        privateRepoKey,
        'secret/dir.md',
        'pii/dir.md',
        ...(osHost.length >= 2 ? [osHost] : []),
        ...(osUser.length >= 2 ? [osUser] : []),
      ];
      for (const tok of forbiddenTokens) {
        assert.equal(cliCombined.includes(tok), false, `CLI output leaked token: ${tok.slice(0, 24)}`);
        assert.equal(directCombined.includes(tok), false, `Direct report leaked token: ${tok.slice(0, 24)}`);
      }
      assert.match(directCombined, /demo@example\.com/);
      assert.match(directCombined, /https:\/\/example\.com\/docs\/page/);
      assert.match(directCombined, /local:\/\/\$\{ASSETS_ROOT\}\/10-Documents\/missing\.pdf/);
      assert.match(directCombined, /<REDACTED:secret-private-key-block>/);
      assert.match(directCombined, /<REDACTED_UNC_PATH>/);
      assert.match(directCombined, /<REDACTED_FILE_URI>/);
      const directHealth = direct.data['sanitized_health'] as Record<string, unknown>;
      assert.ok('mount-1' in (directHealth['readonly_mount_stats'] as Record<string, unknown>));
      assert.equal(
        ((directHealth['cross_ring_dependencies'] as Array<Record<string, unknown>>)[0]?.['target_mount_id']),
        'mount-1'
      );
      assert.equal((direct.data['environment'] as Record<string, unknown>)['install_profile'], 'core');

      // Red-team regression checks: ReDoS safety, 2-slash UNC file://, encodeURIComponent paths,
      // space-containing subpaths, disabled manifest mounts, and tag/alias collision immunity.
      for (const [name, re] of Object.entries(ISSUE_REPORT_PATH_CATCHALL_REGEXES)) {
        assert.equal(hasUnsafeRegex(re.source), false, `Expected ReDoS-safe catch-all regex for ${name}`);
      }
      const prevUser = process.env['USERNAME'];
      const prevHost = process.env['HOSTNAME'];
      process.env['USERNAME'] = 'alice';
      process.env['HOSTNAME'] = 'user';
      let edgeCaseOutcome: ReturnType<typeof buildIssueReportOutcome>;
      try {
        const uncFileUri = 'file://corp-nas/secret share/plan.pdf';
        const obsidianEncoded = `obsidian://open?path=${encodeURIComponent('D:\\SecretFolder\\alice\\acme-private-palace\\secret.md')}`;
        const spacedDrive = 'D:\\Acme Corp\\Merger Plan.pdf';
        const spacedHome = `${os.homedir()}\\My Palace\\Secret Project\\Board Deck.pptx`;
        edgeCaseOutcome = buildIssueReportOutcome({
          palaceRoot: palaceDir,
          manifestPalaceId: privatePalaceId,
          manifestMounts: [
            {
              id: 'soft-disabled-kb',
              ring: 'ring-2',
              mode: 'ro',
              enabled: false,
              local_binding_key: 'soft_disabled_kb_path',
              visibility: 'employer',
              repo_ids: ['corp-private-fw'],
            },
            {
              id: 'mount-1',
              ring: 'ring-2',
              mode: 'ro',
              enabled: false,
              rel_path: '20-Packs/m1',
              visibility: 'employer',
            },
          ],
          localBinding: {
            schema_version: 1,
            machine_id: 'user',
            bindings: { ASSETS_ROOT: path.join(palaceDir, '.pcos', 'assets') },
            repo_roots: { 'mount-1': path.join(tmp, 'm1-repo') },
          },
          mounts: cfg.registry.list(),
          installProfile: 'core',
          optionalLayers: {
            obsidian: { layer: 'layer-b', status: 'skipped_by_profile' },
            cataloging_assets: { layer: 'layer-c', status: 'skipped_by_profile' },
          },
          rawWarnings: ['Owner alice on host user referencing corp-secret-mount and soft-disabled-kb'],
          dbIsolated: true,
          palaceDbExists: true,
          telemetryDbExists: true,
          health: {
            score: 80,
            total_docs: 2,
            active_docs: 2,
            inbox_backlog: 0,
            broken_links: 5,
            stale_anchors: 0,
            decay_candidates: 0,
            duplicate_pairs: 0,
            avg_summary_length: 20,
            summary_over_120_count: 0,
            mount_stats: {
              [privateMountId]: { ring: 'ring-2', mode: 'ro', total_docs: 1, broken_links: 0, duplicate_pairs: 0, decay_candidates: 0 },
            },
            broken_link_details: [
              { source: 'asset_ref', src_doc_key: 'ring0:u1', target_ref: uncFileUri },
              { source: 'edge', src_doc_key: 'ring0:u2', target_ref: obsidianEncoded },
              { source: 'asset_ref', src_doc_key: 'ring0:u3', target_ref: spacedDrive },
              { source: 'asset_ref', src_doc_key: 'ring0:u4', target_ref: spacedHome },
              { source: 'asset_ref', src_doc_key: 'ring0:u4b', target_ref: 'D:\\Extensionless Corp\\Secret Folder' },
              { source: 'edge', src_doc_key: 'ring0:u5', target_ref: 'soft-disabled-kb:spec-doc' },
              { source: 'edge', src_doc_key: 'ring0:u6', target_ref: 'corp-private-fw soft_disabled_kb_path alice' },
            ],
          },
        });
      } finally {
        if (prevUser === undefined) delete process.env['USERNAME'];
        else process.env['USERNAME'] = prevUser;
        if (prevHost === undefined) delete process.env['HOSTNAME'];
        else process.env['HOSTNAME'] = prevHost;
      }
      const edgeCombined = `${JSON.stringify(edgeCaseOutcome.data)}\n${(edgeCaseOutcome.humanLines ?? []).join('\n')}`;
      for (const mustNotAppear of [
        'corp-nas',
        'secret share',
        'SecretFolder',
        'Acme Corp',
        'Merger Plan.pdf',
        'Secret Project',
        'Board Deck.pptx',
        'Extensionless Corp',
        'Secret Folder',
        'soft-disabled-kb',
        'soft_disabled_kb_path',
        'corp-private-fw',
        '<<HOSTNAME>>',
      ]) {
        assert.equal(edgeCombined.includes(mustNotAppear), false, `Edge report leaked or corrupted token: ${mustNotAppear}`);
      }
      const edgeWarnings = edgeCaseOutcome.data['sanitized_warnings'] as string[];
      assert.match(edgeWarnings[0]!, /Owner <USER> on host <HOSTNAME> referencing mount-1 and mount-3/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
