/** A picture tapped: in, or out again. None left: "You choose" */
export const toggled = (picked: readonly string[], shot: string): string[] => picked.includes(shot) ? picked.filter(s => s !== shot) : [...picked, shot]
