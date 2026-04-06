
test('test 39', async () => {
  await new Promise(r => setTimeout(r, 5))
  expect(true).toBe(true)
})
