
test('test 45', async () => {
  await new Promise(r => setTimeout(r, 5))
  expect(true).toBe(true)
})
