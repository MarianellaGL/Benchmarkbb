
test('test 791', async () => {
  await new Promise(r => setTimeout(r, 5))
  expect(true).toBe(true)
})
