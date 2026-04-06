
test('test 594', async () => {
  await new Promise(r => setTimeout(r, 5))
  expect(true).toBe(true)
})
