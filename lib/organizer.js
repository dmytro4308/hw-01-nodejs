import { EventEmitter } from "events";
import fsPromises from "fs/promises";
import fs from "fs";
import { pipeline } from "stream/promises";
import path from "path";

// Define file categories and their extensions
const CATEGORIES = {
  Documents: [
    ".pdf",
    ".docx",
    ".doc",
    ".txt",
    ".md",
    ".xlsx",
    ".pptx",
    ".odt",
    ".pages",
  ],
  Images: [
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".svg",
    ".webp",
    ".bmp",
    ".ico",
    ".tiff",
  ],
  Archives: [".zip", ".rar", ".tar", ".gz", ".7z", ".bz2", ".xz", ".iso"],
  Code: [
    ".js",
    ".py",
    ".java",
    ".cpp",
    ".c",
    ".html",
    ".css",
    ".json",
    ".xml",
    ".yaml",
    ".yml",
    ".ts",
    ".jsx",
    ".tsx",
    ".php",
    ".rb",
    ".go",
  ],
  Videos: [
    ".mp4",
    ".avi",
    ".mkv",
    ".mov",
    ".webm",
    ".flv",
    ".wmv",
    ".m4v",
    ".3gp",
  ],
  Other: [],
};

// Organizer class for copying and organizing files by category
// Extends EventEmitter to emit progress and completion events
class Organizer extends EventEmitter {
  constructor() {
    super();
    this.statistics = {};
    this.totalSize = 0;
    this.totalFiles = 0;
  }

  // Main method to organize files from source to target directory
  async organize(sourceDir, targetDir) {
    try {
      // Verify source directory exists
      const sourceStats = await fsPromises.stat(sourceDir);
      if (!sourceStats.isDirectory()) {
        throw new Error(`Source path is not a directory: ${sourceDir}`);
      }

      // Create target directory if it doesn't exist
      await fsPromises.mkdir(targetDir, { recursive: true });

      // Initialize statistics for each category
      this.initializeStatistics();

      // Emit category folder creation start
      this.emit("folders-start", { count: Object.keys(CATEGORIES).length });

      // Create category directories in target
      await this.createCategoryFolders(targetDir);

      // Emit category folders created
      this.emit("folders-complete");

      // Collect all files to copy
      const allFiles = await this.collectAllFiles(sourceDir);

      // Emit copy start
      this.emit("copy-start", { totalFiles: allFiles.length });

      // Copy files to organized structure
      await this.copyFiles(sourceDir, targetDir, allFiles);

      // Emit completion
      this.emit("organize-complete", this.getOrganizationResults());
      return this.getOrganizationResults();
    } catch (err) {
      this.emit("error", err);
      throw err;
    }
  }

  // Initialize statistics for all categories
  initializeStatistics() {
    for (const category of Object.keys(CATEGORIES)) {
      this.statistics[category] = {
        count: 0,
        totalSize: 0,
      };
    }
  }

  // Create folders for each category in target directory
  async createCategoryFolders(targetDir) {
    for (const category of Object.keys(CATEGORIES)) {
      const categoryPath = path.join(targetDir, category);
      try {
        await fsPromises.mkdir(categoryPath, { recursive: true });
        this.emit("folder-created", { category, path: categoryPath });
      } catch (err) {
        if (err.code !== "EEXIST") {
          throw err;
        }
      }
    }
  }

  // Recursively collect all files from directory
  async collectAllFiles(dirPath) {
    const files = [];

    try {
      await this.scanDirectory(dirPath, files);
    } catch (err) {
      throw err;
    }

    return files;
  }

  // Helper method for recursive directory scanning
  async scanDirectory(currentPath, filesList) {
    try {
      const entries = await fsPromises.readdir(currentPath, {
        withFileTypes: true,
      });

      for (const entry of entries) {
        const fullPath = path.join(currentPath, entry.name);

        try {
          if (entry.isFile()) {
            filesList.push(fullPath);
          } else if (entry.isDirectory()) {
            // Recursively scan subdirectory
            await this.scanDirectory(fullPath, filesList);
          }
        } catch (err) {
          if (err.code !== "EACCES" && err.code !== "ENOENT") {
            console.error(`⚠️  Warning: Could not access ${fullPath}`);
          }
        }
      }
    } catch (err) {
      throw err;
    }
  }

  // Copy files to organized target structure
  async copyFiles(sourceDir, targetDir, files) {
    for (let i = 0; i < files.length; i++) {
      const sourceFile = files[i];

      try {
        // Get file stats
        const fileStats = await fsPromises.stat(sourceFile);

        // Determine category
        const category = this.getFileCategory(sourceFile);

        // Get relative path from source
        const relativePath = path.relative(sourceDir, sourceFile);
        const fileName = path.basename(sourceFile);

        // Build target path
        const categoryPath = path.join(targetDir, category);
        let targetFile = path.join(categoryPath, fileName);

        // Handle file name conflicts
        targetFile = await this.getUniqueFilePath(targetFile);

        // Copy file
        await this.copyFile(sourceFile, targetFile, fileStats.size);

        // Update statistics
        this.statistics[category].count++;
        this.statistics[category].totalSize += fileStats.size;
        this.totalSize += fileStats.size;
        this.totalFiles++;

        // Emit progress update
        this.emit("file-copied", {
          current: i + 1,
          total: files.length,
          fileName,
          category,
        });
      } catch (err) {
        if (err.code !== "EACCES" && err.code !== "ENOENT") {
          console.error(`⚠️  Warning: Could not copy ${sourceFile}`);
        }
        this.emit("copy-error", { file: sourceFile, error: err.message });
      }
    }
  }

  // Copy single file - use appropriate method based on file size
  async copyFile(sourcePath, targetPath, fileSize) {
    const TEN_MB = 10 * 1024 * 1024;

    if (fileSize < TEN_MB) {
      // Use simple copy for small files
      await fsPromises.copyFile(sourcePath, targetPath);
    } else {
      // Use stream pipeline for large files
      await pipeline(
        fs.createReadStream(sourcePath),
        fs.createWriteStream(targetPath)
      );
    }
  }

  // Get category for file based on extension
  getFileCategory(filePath) {
    const ext = path.extname(filePath).toLowerCase();

    for (const [category, extensions] of Object.entries(CATEGORIES)) {
      if (category !== "Other" && extensions.includes(ext)) {
        return category;
      }
    }

    return "Other";
  }

  // Get unique file path if file already exists
  async getUniqueFilePath(filePath) {
    try {
      // Check if file exists
      await fsPromises.access(filePath);
      // File exists, need to generate unique name
      const dir = path.dirname(filePath);
      const ext = path.extname(filePath);
      const nameWithoutExt = path.basename(filePath, ext);

      let counter = 1;
      let newPath = filePath;

      while (true) {
        newPath = path.join(dir, `${nameWithoutExt}(${counter})${ext}`);
        try {
          await fsPromises.access(newPath);
          counter++;
        } catch {
          // File doesn't exist, this path is unique
          return newPath;
        }
      }
    } catch {
      // File doesn't exist, original path is fine
      return filePath;
    }
  }

  // Get formatted organization results
  getOrganizationResults() {
    return {
      categories: this.statistics,
      totalFiles: this.totalFiles,
      totalSize: this.totalSize,
    };
  }
}

export default Organizer;
