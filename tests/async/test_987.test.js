
test('test 987', async () => {
  await new Promise(r => setTimeout(r, 5))
  expect(true).toBe(true)
})
