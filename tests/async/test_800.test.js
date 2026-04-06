
test('test 800', async () => {
  await new Promise(r => setTimeout(r, 5))
  expect(true).toBe(true)
})
