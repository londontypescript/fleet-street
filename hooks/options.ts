// Set from the options when the session starts.
export let mainBranchName = 'main'
// The milestone the ms row follows, by its title; empty to pick one.
export let milestoneName = ''
export let workVisible = true

export const setMainBranchName = (name: string) => {
  mainBranchName = name
}
export const setMilestoneName = (name: string) => {
  milestoneName = name
}
export const setWorkVisible = (visible: boolean) => {
  workVisible = visible
}
