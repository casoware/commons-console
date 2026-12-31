import { expect, test } from 'vitest'
import { execFileSync } from 'node:child_process'

function yaml(path: string) {
  return JSON.parse(execFileSync('bun', ['-e', 'process.stdout.write(JSON.stringify(Bun.YAML.parse(await Bun.file(process.argv[1]).text())))', path], { encoding: 'utf8' }))
}

const compose = yaml('compose.preview.yaml') as any
const workflow = yaml('.github/workflows/ci.yml') as any

test('preview uses one published app image and a durable private volume', () => {
  expect(Object.keys(compose.services).sort()).toEqual(['app', 'postgres'])
  const { app, postgres } = compose.services
  expect(app.image).toContain('PREVIEW_IMAGE')
  expect(app.build).toBeUndefined()
  expect(app.environment.DATABASE_URL).toContain('PREVIEW_DB_PASSWORD:?')
  expect(app.environment.BETTER_AUTH_SECRET).toContain('PREVIEW_AUTH_SECRET:?')
  expect(app.depends_on.postgres.condition).toBe('service_healthy')
  expect(postgres.volumes).toContain('postgres-data:/var/lib/postgresql')
  expect(postgres.ports).toBeUndefined()
  expect(app.volumes).toContain('private-files:/app/private')
  expect(app.ports[0]).toMatch(/^127\.0\.0\.1:/)
})

test('GHCR publishing requires a manual run on reference main and waits for every existing acceptance job', () => {
  const job = workflow.jobs['publish-preview']
  expect(workflow.on).toHaveProperty('workflow_dispatch')
  expect(job.if).toBe("github.event_name == 'workflow_dispatch' && github.repository == 'casoware/commons-console' && github.ref == 'refs/heads/main'")
  expect(job.needs).toEqual(workflow.jobs.verify ? ['verify', 'custom-add-ons'] : ['check', 'package-test'])
  expect(job.permissions).toEqual({ contents: 'read', packages: 'write' })
  const build = job.steps.find((step: any) => step.uses?.startsWith('docker/build-push-action@'))
  expect(build.with.platforms).toBe('linux/amd64')
  expect(build.with.push).toBe(true)
  expect(build.with.tags).toContain(':sha-${{ github.sha }}')
  expect(build.with.labels).toContain('org.opencontainers.image.source=')
  const verify = workflow.jobs.verify ?? workflow.jobs.check
  expect(verify.steps.some((step: any) => step.run === 'node scripts/preview-smoke.mjs')).toBe(true)
  for (const step of job.steps.filter((step: any) => step.uses?.startsWith('docker/'))) expect(step.uses).toMatch(/@[a-f0-9]{40}$/)
})
