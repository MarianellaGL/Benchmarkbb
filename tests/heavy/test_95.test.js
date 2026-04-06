
test('test 95', () => {
  const arr = Array.from({ length: 1000 }, () => Math.random())
  expect(arr.length).toBe(1000)
})
