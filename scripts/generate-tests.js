const fs = require('fs')
const path = require('path')

const COUNT = process.argv[2] || 1000
const TYPE = process.argv[3] || "trivial"

const dir = path.join(__dirname, `../tests/${TYPE}`)
fs.rmSync(dir, { recursive: true, force: true })
fs.mkdirSync(dir, { recursive: true })

for (let i = 0; i < COUNT; i++) {
  let content = ""

  if (TYPE === "trivial") {
    content = `
test('test ${i}', () => {
  expect(1 + 1).toBe(2)
})
`
  }

  if (TYPE === "async") {
    content = `
test('test ${i}', async () => {
  await new Promise(r => setTimeout(r, 5))
  expect(true).toBe(true)
})
`
  }

  if (TYPE === "heavy") {
    content = `
test('test ${i}', () => {
  const arr = Array.from({ length: 1000 }, () => Math.random())
  expect(arr.length).toBe(1000)
})
`
  }

  fs.writeFileSync(path.join(dir, `test_${i}.test.js`), content)
}

console.log(`Generated ${COUNT} ${TYPE} tests`)