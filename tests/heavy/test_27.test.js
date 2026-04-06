
test('test 27', () => {
  const arr = Array.from({ length: 1000 }, () => Math.random())
  expect(arr.length).toBe(1000)
})
