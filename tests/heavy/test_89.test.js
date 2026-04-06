
test('test 89', () => {
  const arr = Array.from({ length: 1000 }, () => Math.random())
  expect(arr.length).toBe(1000)
})
