-- AlterTable
ALTER TABLE "container_image" ADD COLUMN     "networks" TEXT[] DEFAULT ARRAY[]::TEXT[];
