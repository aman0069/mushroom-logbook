export const f43RecipeReference = 'SOP-CM-F43-V3'

export const f43JarRecipe = {
  jarMl: 400,
  riceName: 'Parboiled dry rice',
  riceG: 20,
  lsfmMl: 30,
  spawnMl: 10,
}

type Ingredient = { name: string; gramsPerLiter: number }

export const f43SeedCulture: readonly Ingredient[] = [
  { name: 'Glucose', gramsPerLiter: 15 },
  { name: 'Peptone', gramsPerLiter: 5 },
  { name: 'Yeast Extract', gramsPerLiter: 2.5 },
  { name: 'KH₂PO₄', gramsPerLiter: 3 },
  { name: 'K₂HPO₄', gramsPerLiter: 1 },
  { name: 'MgSO₄·7H₂O', gramsPerLiter: 0.5 },
  { name: 'NaCl', gramsPerLiter: 0.5 },
]

export const f43Lsfm: readonly Ingredient[] = [
  { name: 'D-Glucose', gramsPerLiter: 10 },
  { name: 'Sucrose', gramsPerLiter: 14 },
  { name: 'Peptone', gramsPerLiter: 10 },
  { name: 'Yeast Extract', gramsPerLiter: 10 },
  { name: 'Malt Extract', gramsPerLiter: 10 },
  { name: 'MgSO₄·7H₂O', gramsPerLiter: 0.5 },
  { name: 'KH₂PO₄', gramsPerLiter: 3 },
  { name: 'K₂HPO₄', gramsPerLiter: 1 },
  { name: 'Ca(NO₃)₂', gramsPerLiter: 1 },
]

export function ingredientGrams(ingredient: Ingredient, volumeMl: number) {
  const centigrams = Math.round(ingredient.gramsPerLiter * volumeMl / 10)
  return (centigrams / 100).toFixed(2)
}

export function formatMediaRecipe(ingredients: readonly Ingredient[], volumeMl: number) {
  return ingredients.map((ingredient) => `${ingredient.name} ${ingredientGrams(ingredient, volumeMl)} g`).join(' · ')
}

export const f43RecipeDefaults = {
  riceRecipe: `${f43JarRecipe.riceName} (${f43RecipeReference})`,
  riceAmountPerJarG: String(f43JarRecipe.riceG),
  nutritionRecipe: `LSFM per 1 L (${f43RecipeReference}) — ${formatMediaRecipe(f43Lsfm, 1000)}`,
  nutritionVolumePerJarMl: String(f43JarRecipe.lsfmMl),
}
