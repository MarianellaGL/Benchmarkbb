
test('test 100', async () => {
  await new Promise(r => setTimeout(r, 5))
  expect(true).toBe(true)
})
