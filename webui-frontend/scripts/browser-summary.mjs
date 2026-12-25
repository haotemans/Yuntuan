import { appendFileSync } from 'node:fs'
import { basename } from 'node:path'

export default class BrowserSummary {
  onBegin(_config, suite) {
    this.tests = suite.allTests()
  }

  onEnd() {
    if (!process.env.GITHUB_STEP_SUMMARY) return
    const failures = this.tests.filter(test => !test.ok())
    const skipped = this.tests.filter(test => test.outcome() === 'skipped').length
    const rows = failures.map(({ location, title }) => `- \`${basename(location.file)}:${location.line}\` ${title}`)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, [
      '### Native Shell 浏览器回归',
      '',
      `共 ${this.tests.length} 项，失败 ${failures.length} 项，跳过 ${skipped} 项。`,
      '',
      ...rows, '',
    ].join('\n'))
  }
}
