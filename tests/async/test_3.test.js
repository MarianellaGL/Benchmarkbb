
test('test 3', async () => {
  await new Promise(r => setTimeout(r, 5))
  expect(true).toBe(true)
})
