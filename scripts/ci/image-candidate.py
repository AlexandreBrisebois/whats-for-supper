#!/usr/bin/env python3
"""Resolve successful source checks; archive and promote smoke-tested images."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import urllib.request

SERVICES = ('api', 'pwa', 'migration', 'dietitian-canadian-food-guide')
SMOKE_SERVICES = ('api', 'pwa', 'migration')
REPO_NAMES = {
    'migration': 'db-migration',
    'dietitian-canadian-food-guide': 'diet-agent-canada',
}
REPOS = {s: f'docker.io/brisebois/whats-for-supper-{REPO_NAMES.get(s, s)}'
         for s in SERVICES}
SCHEMA = 1


def run(*args):
    return subprocess.check_output(args, text=True).strip()


def checksum(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def image_ref(service, revision, channel, arch):
    return f'wfs-ci-{service}:{revision}-{channel}-{arch}'


def eligible(run_info, revision, channel, repository):
    branch = run_info.get('head_branch')
    return (run_info.get('head_sha') == revision
            and run_info.get('event') == 'push'
            and run_info.get('conclusion') == 'success'
            and run_info.get('status') == 'completed'
            and run_info.get('head_repository', {}).get('full_name') == repository
            and bool(branch)
            and ('stable' if branch == 'main' else 'beta') == channel)


def api(path):
    request = urllib.request.Request(f'https://api.github.com/repos/{os.environ["GITHUB_REPOSITORY"]}/{path}',
                                    headers={'Authorization': f'Bearer {os.environ["GH_TOKEN"]}',
                                             'Accept': 'application/vnd.github+json'})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def find_validation(revision, channel):
    # Exact-SHA endpoint and push-only selection exclude PR merge successes.
    runs = api(f'actions/workflows/ci.yml/runs?head_sha={revision}&event=push&status=success&per_page=100')
    for item in runs['workflow_runs']:
        if eligible(item, revision, channel, os.environ['GITHUB_REPOSITORY']):
            return str(item['id'])
    return ''


def compose(revision, channel, arch, directory):
    directory.mkdir(parents=True, exist_ok=True)
    refs = {service: {'image': image_ref(service, revision, channel, arch), 'pull_policy': 'never'}
            for service in SMOKE_SERVICES}
    (directory / 'compose.json').write_text(json.dumps({'services': refs}))


def inspect(ref):
    return json.loads(run('docker', 'image', 'inspect', ref))[0]


def check_image(info, revision, channel, arch, image_id=None):
    labels = info.get('Config', {}).get('Labels', {})
    if (info.get('Architecture') != arch or info.get('Os') != 'linux'
            or labels.get('org.opencontainers.image.revision') != revision
            or labels.get('io.whats-for-supper.channel') != channel
            or (image_id is not None and info.get('Id') != image_id)):
        raise ValueError('Candidate image platform, revision, channel or ID mismatch')


def archive_service(service, revision, channel, arch, directory, run_id):
    ref = image_ref(service, revision, channel, arch)
    info = inspect(ref)
    check_image(info, revision, channel, arch)
    path = directory / f'{service}.tar'
    subprocess.run(['docker', 'save', '--output', str(path), ref], check=True)
    metadata = {'schema': SCHEMA, 'revision': revision, 'channel': channel, 'arch': arch,
                'run_id': str(run_id), 'service': service, 'id': info['Id'], 'sha256': checksum(path)}
    (directory / f'candidate-{service}.json').write_text(json.dumps(metadata, indent=2) + '\n')


def archive(revision, channel, arch, directory, services=SERVICES):
    directory.mkdir(parents=True, exist_ok=True)
    run_id = os.environ['GITHUB_RUN_ID']
    with ThreadPoolExecutor(max_workers=len(services)) as pool:
        list(pool.map(lambda s: archive_service(s, revision, channel, arch, directory, run_id), services))


def verify_service_metadata(metadata, service, revision, channel, arch, run_id, directory):
    expected = {'schema': SCHEMA, 'revision': revision, 'channel': channel,
                'arch': arch, 'run_id': str(run_id), 'service': service}
    if any(metadata.get(k) != v for k, v in expected.items()) or not metadata.get('id'):
        raise ValueError(f'Candidate source/run/schema/service metadata mismatch: {service}')
    if checksum(directory / f'{service}.tar') != metadata.get('sha256'):
        raise ValueError(f'Candidate archive checksum mismatch: {service}')


def load_verified_service(service, revision, channel, arch, run_id, directory):
    metadata = json.loads((directory / f'candidate-{service}.json').read_text())
    verify_service_metadata(metadata, service, revision, channel, arch, run_id, directory)
    subprocess.run(['docker', 'load', '--input', str(directory / f'{service}.tar')], check=True)
    ref = image_ref(service, revision, channel, arch)
    info = inspect(ref)
    check_image(info, revision, channel, arch, metadata['id'])
    return ref


def load_candidates(revision, channel, arch, directory, run_id, services=SMOKE_SERVICES):
    with ThreadPoolExecutor(max_workers=len(services)) as pool:
        list(pool.map(lambda s: load_verified_service(s, revision, channel, arch, run_id, directory), services))


def publish_service(service, revision, channel, arch, directory, run_id):
    ref = load_verified_service(service, revision, channel, arch, run_id, directory)
    target = f'{REPOS[service]}:candidate-{os.environ["GITHUB_RUN_ID"]}-{os.environ["GITHUB_RUN_ATTEMPT"]}-{arch}'
    subprocess.run(['docker', 'tag', ref, target], check=True)
    subprocess.run(['docker', 'push', target], check=True)
    info = inspect(target)
    return next(d for d in info['RepoDigests'] if d.split('@')[0].removeprefix('docker.io/')
                == REPOS[service].removeprefix('docker.io/'))


def publish(revision, channel, arch, directory, run_id):
    with ThreadPoolExecutor(max_workers=len(SERVICES)) as pool:
        digests = list(pool.map(
            lambda s: publish_service(s, revision, channel, arch, directory, run_id), SERVICES))
    refs = dict(zip(SERVICES, digests))
    (directory / f'published-{arch}.json').write_text(json.dumps(refs))


def create_manifest(service, platforms, version):
    refs = [p[service] for p in platforms]
    if any(not re.fullmatch(re.escape(REPOS[service].removeprefix('docker.io/')) + r'@sha256:[0-9a-f]{64}',
                            ref.removeprefix('docker.io/')) for ref in refs):
        raise ValueError('Unexpected candidate registry digest')
    subprocess.run(['docker', 'buildx', 'imagetools', 'create', '--tag',
                    f'{REPOS[service]}:{version}', *refs], check=True)


def manifests(directory, version):
    # Both native smoke/publish jobs must succeed before any final tag exists.
    platforms = [json.loads((directory / f'published-{a}.json').read_text()) for a in ('amd64', 'arm64')]
    with ThreadPoolExecutor(max_workers=len(SERVICES)) as pool:
        list(pool.map(lambda s: create_manifest(s, platforms, version), SERVICES))


def parse_services(raw, default):
    if not raw:
        return default
    selected = tuple(s.strip() for s in raw.split(',') if s.strip())
    if not selected or any(s not in SERVICES for s in selected):
        raise ValueError(f'Invalid services selection: {raw}')
    return selected


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['find', 'compose', 'archive', 'load', 'publish', 'manifests'])
    parser.add_argument('--revision', default=os.environ.get('REVISION', ''))
    parser.add_argument('--channel', choices=['stable', 'beta'], default=os.environ.get('CHANNEL', 'beta'))
    parser.add_argument('--arch', choices=['amd64', 'arm64'], default=os.environ.get('ARCH', 'amd64'))
    parser.add_argument('--directory', type=Path, default=Path('.task/container-candidate'))
    parser.add_argument('--run-id', default=os.environ.get('CANDIDATE_RUN_ID', ''))
    parser.add_argument('--version', default=os.environ.get('VERSION', ''))
    parser.add_argument('--services', default='')
    args = parser.parse_args()
    if args.command != 'manifests' and not re.fullmatch('[0-9a-f]{40}', args.revision):
        parser.error('A full commit SHA is required')
    if args.command == 'find':
        found = find_validation(args.revision, args.channel)
        with open(os.environ['GITHUB_OUTPUT'], 'a') as output:
            output.write(f'run-id={found}\n')
    elif args.command == 'manifests':
        if not re.fullmatch(r'\d+\.\d+\.\d+(?:-beta\.[1-9]\d*)?', args.version):
            parser.error('Invalid release version')
        manifests(args.directory, args.version)
    elif args.command == 'archive':
        archive(args.revision, args.channel, args.arch, args.directory, parse_services(args.services, SERVICES))
    elif args.command == 'load':
        load_candidates(args.revision, args.channel, args.arch, args.directory,
                        args.run_id or os.environ['GITHUB_RUN_ID'], parse_services(args.services, SMOKE_SERVICES))
    elif args.command == 'publish':
        publish(args.revision, args.channel, args.arch, args.directory, args.run_id)
    else:
        globals()[args.command](args.revision, args.channel, args.arch, args.directory)


if __name__ == '__main__':
    main()
