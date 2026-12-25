import { definePlugin } from '../../server/core/sdk'
import { createGithub } from './client'
import { demo } from './demo'
import { createDeploys, pinOf } from './deploy'
import { repoOf } from './read'

const NO_NEWS = 'No news from GitHub'
export default definePlugin({
  id: 'github',
  register(ctx) {
    const github = createGithub(ctx), deploys = createDeploys(ctx, github.shared)
    ctx.registerSource({ name: 'GitHub', problem: github.problem })
    ctx.registerCheck({
      id: 'github',
      every: '2m', // how often it may ask; client.ts decides whether it is time to
      nodeTypes: ['repo'],
      serial: 'github', // both checks wait for the same queue: outage checks keep the other places
      when: (n) => { // asked for every node before the first run, so the share of each repo in the request limit is right from the start
        const repo = repoOf(n)
        if (repo && !n.mock) github.expect(repo)
        return !!repo
      },
      words: { degraded: 'CI failing', unknown: NO_NEWS },
      run: (n, { asked }) => n.mock ? { status: 'ok', detail: 'made-up data', same: !asked } : github.check(n, repoOf(n)!, asked, () => deploys.pinned(n)),
      details: (n) => n.mock ? demo(repoOf(n)!, Date.now()) : { ...github.details(repoOf(n)!, deploys.pinned(n)), deploy: !!pinOf(n) },
    })
    ctx.registerCheck({
      id: 'deploy',
      every: '2m', // more often while one runs
      nodeTypes: ['repo'],
      serial: 'github',
      when: (n) => deploys.follow(n),
      words: { degraded: 'Deploy failed', unknown: NO_NEWS },
      run: (n, { asked }) => deploys.check(n, asked),
      details: (n, { token }) => deploys.details(n, token),
      deploys: (n, { token }) => deploys.deploys(n, token),
    })
    ctx.registerAction({ id: 'deploy', check: 'deploy', run: (n, { expect }, by) => deploys.start(n, by, expect) })
    ctx.registerAction({ id: 'rerun', check: 'deploy', run: (n, { run, expect }, by) => deploys.rerun(n, run, by, expect) })
    ctx.registerAction({ id: 'cancel', check: 'deploy', run: (n, { run, expect }) => deploys.cancel(n, run, expect) })
    ctx.registerAction({ id: 'deploy-options', person: true, looks: true, run: (n) => deploys.options(n) })
    ctx.registerAction({ id: 'deploy-setup', person: true, check: 'deploy', run: (n, { choice }) => deploys.setUp(n, choice) })
  },
})
