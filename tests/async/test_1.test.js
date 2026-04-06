
test('test 1', async () => {
  await new Promise(r => setTimeout(r, 5))
  expect(true).toBe(true)
})
