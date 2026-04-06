
test('test 734', async () => {
  await new Promise(r => setTimeout(r, 5))
  expect(true).toBe(true)
})
