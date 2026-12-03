/**
 * Where the "Open in Colab" links point: the notebooks in docs/notebooks on
 * the `main` branch of lightriderinc/lr_quantum_platform. Colab loads a
 * notebook straight from GitHub, so the URL names the repo and branch.
 *
 * Every deployment, previews included, links to `main`: that is where the
 * published notebooks live. A notebook added on another branch only opens in
 * Colab once it is merged to main.
 */
export const COLAB_NOTEBOOK_BRANCH = "main";

export const COLAB_NOTEBOOKS_BASE_URL = `https://colab.research.google.com/github/lightriderinc/lr_quantum_platform/blob/${COLAB_NOTEBOOK_BRANCH}/docs/notebooks`;

/** Full Colab URL for one notebook file, e.g. "quantum-quickstart.ipynb". */
export function colabNotebookUrl(notebook: string): string {
  return `${COLAB_NOTEBOOKS_BASE_URL}/${notebook}`;
}
